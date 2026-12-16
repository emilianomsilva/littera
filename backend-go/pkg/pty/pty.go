package pty

import (
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"littera-go/pkg/host"

	"github.com/creack/pty"
)

const maxScrollback = 2000

// notifyCoalesce bounds change notifications to roughly 30 per second per
// session so bursty terminal output (e.g. `yes` or a large `cat`) does not
// flood event subscribers.
const notifyCoalesce = 33 * time.Millisecond

type Cell struct {
	Ch        rune    `json:"ch"`
	Fg        *string `json:"fg"`
	Bg        *string `json:"bg"`
	Bold      bool    `json:"bold"`
	Italic    bool    `json:"italic"`
	Underline bool    `json:"underline"`
	Inverse   bool    `json:"inverse"`
	Dim       bool    `json:"dim"`
}

type Snapshot struct {
	Generation    uint64 `json:"generation"`
	Changed       bool   `json:"changed"`
	Cols          int    `json:"cols"`
	Rows          int    `json:"rows"`
	Cells         []Cell `json:"cells"`
	CursorRow     int    `json:"cursorRow"`
	CursorCol     int    `json:"cursorCol"`
	CursorVisible bool   `json:"cursorVisible"`
	Exited        *int   `json:"exited"`
	Title         string `json:"title"`
	DisplayOffset int    `json:"displayOffset"`
	ScrollbackLen int    `json:"scrollbackLen"`
}

type parseState int

const (
	stateNormal parseState = iota
	stateEsc
	stateCSI
	stateOSC
	stateOSCEsc
	stateSkipOne
)

type Session struct {
	mu            sync.Mutex
	id            uint64
	master        *os.File
	cmd           *exec.Cmd
	closed        bool
	cols, rows    int
	generation    uint64
	exited        *int
	title         string
	screen        [][]Cell
	scrollback    [][]Cell
	displayOffset int
	curRow        int
	curCol        int
	curVisible    bool
	savedRow      int
	savedCol      int

	// Alternate screen buffer (?1049h / ?1049l)
	inAlt     bool
	altScreen [][]Cell
	altCurRow int
	altCurCol int

	// Current SGR attributes
	fg        *string
	bg        *string
	bold      bool
	italic    bool
	underline bool
	inverse   bool
	dim       bool

	// Incremental VT/UTF-8 parser state
	state   parseState
	csiBuf  []byte
	oscBuf  []byte
	utf8Buf []byte
}

type Manager struct {
	mu       sync.Mutex
	next     uint64
	sessions map[uint64]*Session

	onChange        func(id uint64, generation uint64)
	notifyScheduled map[uint64]bool
}

func NewManager() *Manager {
	return &Manager{
		sessions:        map[uint64]*Session{},
		notifyScheduled: map[uint64]bool{},
	}
}

// SetOnChange registers a callback that is notified when a session's terminal
// output is processed or the session exits. Notifications are coalesced per
// session (at most about 30/sec), run outside all Manager/Session mutexes, and
// never block the PTY read loop.
func (m *Manager) SetOnChange(fn func(id uint64, generation uint64)) {
	m.mu.Lock()
	m.onChange = fn
	m.mu.Unlock()
}

func (m *Manager) notifyChange(id uint64) {
	m.mu.Lock()
	fn := m.onChange
	_, alive := m.sessions[id]
	if fn == nil || !alive || m.notifyScheduled[id] {
		m.mu.Unlock()
		return
	}
	if m.notifyScheduled == nil {
		m.notifyScheduled = map[uint64]bool{}
	}
	m.notifyScheduled[id] = true
	m.mu.Unlock()

	time.AfterFunc(notifyCoalesce, func() { m.fireChange(id) })
}

func (m *Manager) fireChange(id uint64) {
	m.mu.Lock()
	delete(m.notifyScheduled, id)
	fn := m.onChange
	s, alive := m.sessions[id]
	m.mu.Unlock()
	if fn == nil || !alive {
		return
	}
	s.mu.Lock()
	gen := s.generation
	s.mu.Unlock()

	// Best effort: skip notifications for sessions removed while the timer
	// was pending or while we read the generation.
	m.mu.Lock()
	_, alive = m.sessions[id]
	m.mu.Unlock()
	if !alive {
		return
	}
	func() {
		defer func() { _ = recover() }()
		fn(id, gen)
	}()
}

func shell() (string, []string) {
	return host.Shell()
}

func clampSize(cols, rows int) (int, int) {
	if cols < 20 {
		cols = 20
	}
	if cols > 400 {
		cols = 400
	}
	if rows < 5 {
		rows = 5
	}
	if rows > 200 {
		rows = 200
	}
	return cols, rows
}

func makeRow(cols int) []Cell {
	r := make([]Cell, cols)
	for i := range r {
		r[i] = Cell{Ch: ' '}
	}
	return r
}

func makeGrid(cols, rows int) [][]Cell {
	g := make([][]Cell, rows)
	for i := range g {
		g[i] = makeRow(cols)
	}
	return g
}

func (m *Manager) Create(cwd *string, cols, rows int) (uint64, error) {
	cols, rows = clampSize(cols, rows)
	name, args := shell()
	cmd := exec.Command(name, args...)
	if cwd != nil && *cwd != "" {
		cmd.Dir = *cwd
	}
	env := os.Environ()
	hasTerm := false
	for _, e := range env {
		if strings.HasPrefix(e, "TERM=") {
			hasTerm = true
			break
		}
	}
	if !hasTerm {
		env = append(env, "TERM=xterm-256color")
	}
	cmd.Env = env
	master, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
	if err != nil {
		return 0, err
	}
	m.mu.Lock()
	m.next++
	id := m.next
	s := &Session{
		id:         id,
		master:     master,
		cmd:        cmd,
		cols:       cols,
		rows:       rows,
		generation: 1,
		title:      name,
		curVisible: true,
		screen:     makeGrid(cols, rows),
	}
	m.sessions[id] = s
	m.mu.Unlock()

	go func() {
		buf := make([]byte, 8192)
		for {
			n, rerr := master.Read(buf)
			if n > 0 {
				s.mu.Lock()
				s.feedBytes(buf[:n])
				s.generation++
				s.mu.Unlock()
				m.notifyChange(id)
			}
			if rerr != nil {
				_ = cmd.Wait()
				code := 0
				if cmd.ProcessState != nil {
					code = cmd.ProcessState.ExitCode()
				}
				s.mu.Lock()
				s.exited = &code
				s.generation++
				s.mu.Unlock()
				m.notifyChange(id)
				break
			}
		}
	}()
	return id, nil
}

func (s *Session) blankCell() Cell {
	return Cell{Ch: ' '}
}

func (s *Session) currentCell(ch rune) Cell {
	return Cell{
		Ch:        ch,
		Fg:        s.fg,
		Bg:        s.bg,
		Bold:      s.bold,
		Italic:    s.italic,
		Underline: s.underline,
		Inverse:   s.inverse,
		Dim:       s.dim,
	}
}

func (s *Session) scrollUp() {
	if !s.inAlt {
		top := make([]Cell, len(s.screen[0]))
		copy(top, s.screen[0])
		s.scrollback = append(s.scrollback, top)
		if len(s.scrollback) > maxScrollback {
			s.scrollback = s.scrollback[len(s.scrollback)-maxScrollback:]
		}
		if s.displayOffset > 0 && s.displayOffset < len(s.scrollback) {
			s.displayOffset++
		}
	}
	copy(s.screen, s.screen[1:])
	s.screen[len(s.screen)-1] = makeRow(s.cols)
}

func (s *Session) newline() {
	if s.curRow < s.rows-1 {
		s.curRow++
	} else {
		s.scrollUp()
	}
}

func (s *Session) putRune(r rune) {
	if r < 32 || r == 127 {
		return
	}
	if s.curCol >= s.cols {
		s.curCol = 0
		s.newline()
	}
	if s.curRow >= 0 && s.curRow < s.rows && s.curCol >= 0 && s.curCol < s.cols {
		s.screen[s.curRow][s.curCol] = s.currentCell(r)
	}
	s.curCol++
}

func (s *Session) feedBytes(data []byte) {
	for _, b := range data {
		switch s.state {
		case stateSkipOne:
			s.state = stateNormal
			continue
		case stateEsc:
			s.handleEsc(b)
			continue
		case stateCSI:
			if b >= 0x40 && b <= 0x7E {
				s.handleCSI(string(s.csiBuf), b)
				s.csiBuf = s.csiBuf[:0]
				s.state = stateNormal
			} else if len(s.csiBuf) < 128 {
				s.csiBuf = append(s.csiBuf, b)
			}
			continue
		case stateOSC:
			if b == 0x07 {
				s.handleOSC(string(s.oscBuf))
				s.oscBuf = s.oscBuf[:0]
				s.state = stateNormal
			} else if b == 0x1b {
				s.state = stateOSCEsc
			} else if len(s.oscBuf) < 512 {
				s.oscBuf = append(s.oscBuf, b)
			}
			continue
		case stateOSCEsc:
			if b == '\\' {
				s.handleOSC(string(s.oscBuf))
				s.oscBuf = s.oscBuf[:0]
				s.state = stateNormal
			} else {
				s.oscBuf = s.oscBuf[:0]
				s.state = stateNormal
				s.handleEsc(b)
			}
			continue
		}

		// stateNormal: handle UTF-8 continuation / control bytes
		if len(s.utf8Buf) > 0 {
			if b&0xC0 == 0x80 {
				s.utf8Buf = append(s.utf8Buf, b)
				if utf8.FullRune(s.utf8Buf) {
					r, _ := utf8.DecodeRune(s.utf8Buf)
					s.utf8Buf = s.utf8Buf[:0]
					s.putRune(r)
				}
				continue
			}
			s.utf8Buf = s.utf8Buf[:0]
		}

		switch b {
		case 0x1b:
			s.state = stateEsc
		case '\n', '\v', '\f':
			s.newline()
		case '\r':
			s.curCol = 0
		case '\b':
			if s.curCol > 0 {
				s.curCol--
			}
		case '\t':
			next := (s.curCol/8 + 1) * 8
			if next >= s.cols {
				next = s.cols - 1
			}
			s.curCol = next
		case 0x07:
			// bell: ignore
		default:
			if b < 0x80 {
				s.putRune(rune(b))
			} else {
				s.utf8Buf = append(s.utf8Buf[:0], b)
			}
		}
	}
}

func (s *Session) handleEsc(b byte) {
	switch b {
	case '[':
		s.csiBuf = s.csiBuf[:0]
		s.state = stateCSI
	case ']':
		s.oscBuf = s.oscBuf[:0]
		s.state = stateOSC
	case '(', ')', '*', '+':
		s.state = stateSkipOne
	case '7':
		s.savedRow, s.savedCol = s.curRow, s.curCol
		s.state = stateNormal
	case '8':
		s.curRow, s.curCol = clampPos(s.savedRow, s.savedCol, s.rows, s.cols)
		s.state = stateNormal
	case 'M':
		// Reverse index
		if s.curRow > 0 {
			s.curRow--
		} else {
			copy(s.screen[1:], s.screen[:len(s.screen)-1])
			s.screen[0] = makeRow(s.cols)
		}
		s.state = stateNormal
	case 'c':
		s.screen = makeGrid(s.cols, s.rows)
		s.curRow, s.curCol = 0, 0
		s.resetAttrs()
		s.state = stateNormal
	default:
		s.state = stateNormal
	}
}

func (s *Session) handleOSC(osc string) {
	if idx := strings.IndexByte(osc, ';'); idx >= 0 {
		code := osc[:idx]
		val := osc[idx+1:]
		if code == "0" || code == "2" {
			if val != "" {
				s.title = val
			}
		}
	}
}

func clampPos(r, c, rows, cols int) (int, int) {
	if r < 0 {
		r = 0
	}
	if r >= rows {
		r = rows - 1
	}
	if c < 0 {
		c = 0
	}
	if c >= cols {
		c = cols - 1
	}
	return r, c
}

func parseCSIParams(raw string) (bool, []int) {
	priv := false
	if strings.HasPrefix(raw, "?") {
		priv = true
		raw = raw[1:]
	}
	if raw == "" {
		return priv, nil
	}
	parts := strings.Split(raw, ";")
	out := make([]int, len(parts))
	for i, p := range parts {
		if p == "" {
			out[i] = 0
		} else {
			v, _ := strconv.Atoi(p)
			out[i] = v
		}
	}
	return priv, out
}

func paramOr(params []int, idx, def int) int {
	if idx >= len(params) || params[idx] <= 0 {
		return def
	}
	return params[idx]
}

func (s *Session) handleCSI(raw string, final byte) {
	priv, params := parseCSIParams(raw)
	if priv {
		mode := paramOr(params, 0, 0)
		switch final {
		case 'h':
			if mode == 25 {
				s.curVisible = true
			} else if mode == 1049 && !s.inAlt {
				s.altScreen = s.screen
				s.altCurRow, s.altCurCol = s.curRow, s.curCol
				s.screen = makeGrid(s.cols, s.rows)
				s.curRow, s.curCol = 0, 0
				s.inAlt = true
			}
		case 'l':
			if mode == 25 {
				s.curVisible = false
			} else if mode == 1049 && s.inAlt {
				if len(s.altScreen) == s.rows && len(s.altScreen[0]) == s.cols {
					s.screen = s.altScreen
				} else {
					s.screen = makeGrid(s.cols, s.rows)
				}
				s.curRow, s.curCol = clampPos(s.altCurRow, s.altCurCol, s.rows, s.cols)
				s.altScreen = nil
				s.inAlt = false
			}
		}
		return
	}

	switch final {
	case 'A': // Up
		s.curRow -= paramOr(params, 0, 1)
		if s.curRow < 0 {
			s.curRow = 0
		}
	case 'B': // Down
		s.curRow += paramOr(params, 0, 1)
		if s.curRow >= s.rows {
			s.curRow = s.rows - 1
		}
	case 'C': // Right
		s.curCol += paramOr(params, 0, 1)
		if s.curCol >= s.cols {
			s.curCol = s.cols - 1
		}
	case 'D': // Left
		s.curCol -= paramOr(params, 0, 1)
		if s.curCol < 0 {
			s.curCol = 0
		}
	case 'G': // Cursor horizontal absolute
		s.curCol = paramOr(params, 0, 1) - 1
		_, s.curCol = clampPos(s.curRow, s.curCol, s.rows, s.cols)
	case 'd': // Vertical position absolute
		s.curRow = paramOr(params, 0, 1) - 1
		s.curRow, _ = clampPos(s.curRow, s.curCol, s.rows, s.cols)
	case 'H', 'f': // Cursor position
		r := paramOr(params, 0, 1) - 1
		c := paramOr(params, 1, 1) - 1
		s.curRow, s.curCol = clampPos(r, c, s.rows, s.cols)
	case 'J': // Erase in display
		mode := 0
		if len(params) > 0 {
			mode = params[0]
		}
		switch mode {
		case 0:
			for c := s.curCol; c < s.cols; c++ {
				s.screen[s.curRow][c] = s.blankCell()
			}
			for r := s.curRow + 1; r < s.rows; r++ {
				s.screen[r] = makeRow(s.cols)
			}
		case 1:
			for r := 0; r < s.curRow; r++ {
				s.screen[r] = makeRow(s.cols)
			}
			for c := 0; c <= s.curCol && c < s.cols; c++ {
				s.screen[s.curRow][c] = s.blankCell()
			}
		case 2, 3:
			s.screen = makeGrid(s.cols, s.rows)
			if mode == 3 {
				s.scrollback = nil
				s.displayOffset = 0
			}
		}
	case 'K': // Erase in line
		mode := 0
		if len(params) > 0 {
			mode = params[0]
		}
		switch mode {
		case 0:
			for c := s.curCol; c < s.cols; c++ {
				s.screen[s.curRow][c] = s.blankCell()
			}
		case 1:
			for c := 0; c <= s.curCol && c < s.cols; c++ {
				s.screen[s.curRow][c] = s.blankCell()
			}
		case 2:
			s.screen[s.curRow] = makeRow(s.cols)
		}
	case 'L': // Insert lines
		n := paramOr(params, 0, 1)
		if n > s.rows {
			n = s.rows
		}
		for i := 0; i < n && s.curRow < s.rows; i++ {
			copy(s.screen[s.curRow+1:], s.screen[s.curRow:s.rows-1])
			s.screen[s.curRow] = makeRow(s.cols)
		}
	case 'M': // Delete lines
		n := paramOr(params, 0, 1)
		if n > s.rows {
			n = s.rows
		}
		for i := 0; i < n && s.curRow < s.rows; i++ {
			copy(s.screen[s.curRow:], s.screen[s.curRow+1:])
			s.screen[s.rows-1] = makeRow(s.cols)
		}
	case 'P': // Delete chars
		n := paramOr(params, 0, 1)
		row := s.screen[s.curRow]
		if s.curCol+n < s.cols {
			copy(row[s.curCol:], row[s.curCol+n:])
			for c := s.cols - n; c < s.cols; c++ {
				row[c] = s.blankCell()
			}
		} else {
			for c := s.curCol; c < s.cols; c++ {
				row[c] = s.blankCell()
			}
		}
	case 's':
		s.savedRow, s.savedCol = s.curRow, s.curCol
	case 'u':
		s.curRow, s.curCol = clampPos(s.savedRow, s.savedCol, s.rows, s.cols)
	case 'm':
		s.handleSGR(params)
	}
}

var ansi16 = []string{
	"#1e1e1e", "#cd3131", "#0dbc79", "#e5e510", "#2472c8", "#bc3fbc", "#11a8cd", "#e5e5e5",
	"#666666", "#f14c4c", "#23d18b", "#f5f543", "#3b8eea", "#d670d6", "#29b8db", "#ffffff",
}

func colorPtr(hex string) *string { return &hex }

func ansi256Color(n int) *string {
	if n < 0 {
		return nil
	}
	if n < 16 {
		return colorPtr(ansi16[n])
	}
	if n < 232 {
		n -= 16
		r := (n / 36) * 51
		g := ((n / 6) % 6) * 51
		b := (n % 6) * 51
		return colorPtr(fmt.Sprintf("#%02x%02x%02x", r, g, b))
	}
	if n <= 255 {
		v := 8 + (n-232)*10
		return colorPtr(fmt.Sprintf("#%02x%02x%02x", v, v, v))
	}
	return nil
}

func (s *Session) resetAttrs() {
	s.fg, s.bg = nil, nil
	s.bold, s.italic, s.underline, s.inverse, s.dim = false, false, false, false, false
}

func (s *Session) handleSGR(params []int) {
	if len(params) == 0 {
		s.resetAttrs()
		return
	}
	for i := 0; i < len(params); i++ {
		p := params[i]
		switch {
		case p == 0:
			s.resetAttrs()
		case p == 1:
			s.bold = true
		case p == 2:
			s.dim = true
		case p == 3:
			s.italic = true
		case p == 4:
			s.underline = true
		case p == 7:
			s.inverse = true
		case p == 22:
			s.bold, s.dim = false, false
		case p == 23:
			s.italic = false
		case p == 24:
			s.underline = false
		case p == 27:
			s.inverse = false
		case p >= 30 && p <= 37:
			s.fg = colorPtr(ansi16[p-30])
		case p == 39:
			s.fg = nil
		case p >= 40 && p <= 47:
			s.bg = colorPtr(ansi16[p-40])
		case p == 49:
			s.bg = nil
		case p >= 90 && p <= 97:
			s.fg = colorPtr(ansi16[p-90+8])
		case p >= 100 && p <= 107:
			s.bg = colorPtr(ansi16[p-100+8])
		case (p == 38 || p == 48) && i+1 < len(params):
			isFg := p == 38
			mode := params[i+1]
			var c *string
			if mode == 5 && i+2 < len(params) {
				c = ansi256Color(params[i+2])
				i += 2
			} else if mode == 2 && i+4 < len(params) {
				c = colorPtr(fmt.Sprintf("#%02x%02x%02x", params[i+2]&0xff, params[i+3]&0xff, params[i+4]&0xff))
				i += 4
			}
			if c != nil {
				if isFg {
					s.fg = c
				} else {
					s.bg = c
				}
			}
		}
	}
}

func (m *Manager) get(id uint64) (*Session, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	s, ok := m.sessions[id]
	if !ok {
		return nil, fmt.Errorf("Unknown terminal")
	}
	return s, nil
}

func (m *Manager) Write(id uint64, data string) error {
	if len(data) > 64*1024 {
		return fmt.Errorf("Input too large")
	}
	s, err := m.get(id)
	if err != nil {
		return err
	}
	s.mu.Lock()
	if s.closed || s.master == nil {
		s.mu.Unlock()
		return fmt.Errorf("Terminal closed")
	}
	master := s.master
	s.mu.Unlock()
	_, err = master.WriteString(data)
	return err
}

var fnKeys = map[string]string{
	"F1": "\x1bOP", "F2": "\x1bOQ", "F3": "\x1bOR", "F4": "\x1bOS",
	"F5": "\x1b[15~", "F6": "\x1b[17~", "F7": "\x1b[18~", "F8": "\x1b[19~",
	"F9": "\x1b[20~", "F10": "\x1b[21~", "F11": "\x1b[23~", "F12": "\x1b[24~",
}

func (m *Manager) Key(id uint64, key string, ctrl, alt, shift bool) (bool, error) {
	s, err := m.get(id)
	if err != nil {
		return false, err
	}
	seq := ""
	switch key {
	case "Enter":
		seq = "\r"
	case "Tab":
		if shift {
			seq = "\x1b[Z"
		} else {
			seq = "\t"
		}
	case "Backspace":
		seq = "\x7f"
	case "Escape":
		seq = "\x1b"
	case "Up":
		seq = "\x1b[A"
	case "Down":
		seq = "\x1b[B"
	case "Right":
		seq = "\x1b[C"
	case "Left":
		seq = "\x1b[D"
	case "Home":
		seq = "\x1b[H"
	case "End":
		seq = "\x1b[F"
	case "PageUp":
		seq = "\x1b[5~"
	case "PageDown":
		seq = "\x1b[6~"
	case "Insert":
		seq = "\x1b[2~"
	case "Delete":
		seq = "\x1b[3~"
	default:
		if fseq, ok := fnKeys[key]; ok {
			seq = fseq
		} else if len(key) == 1 {
			seq = key
		} else {
			return false, fmt.Errorf("Unknown key: %s", key)
		}
	}
	if ctrl && len(seq) == 1 {
		c := seq[0]
		if c >= 'a' && c <= 'z' {
			seq = string([]byte{c - 'a' + 1})
		} else if c >= 'A' && c <= 'Z' {
			seq = string([]byte{c - 'A' + 1})
		}
	}
	if alt {
		seq = "\x1b" + seq
	}
	s.mu.Lock()
	if s.closed || s.master == nil {
		s.mu.Unlock()
		return false, fmt.Errorf("Terminal closed")
	}
	master := s.master
	s.mu.Unlock()
	_, err = master.WriteString(seq)
	return err == nil, err
}

func resizeGrid(src [][]Cell, cols, rows int) [][]Cell {
	next := makeGrid(cols, rows)
	copyRows := rows
	if len(src) < copyRows {
		copyRows = len(src)
	}
	for r := 0; r < copyRows; r++ {
		copyCols := cols
		if len(src[r]) < copyCols {
			copyCols = len(src[r])
		}
		copy(next[r][:copyCols], src[r][:copyCols])
	}
	return next
}

func (m *Manager) Resize(id uint64, cols, rows int) error {
	s, err := m.get(id)
	if err != nil {
		return err
	}
	cols, rows = clampSize(cols, rows)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.master == nil {
		return fmt.Errorf("Terminal closed")
	}
	if err := pty.Setsize(s.master, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)}); err != nil {
		return err
	}
	s.screen = resizeGrid(s.screen, cols, rows)
	if s.altScreen != nil {
		s.altScreen = resizeGrid(s.altScreen, cols, rows)
	}
	s.cols, s.rows = cols, rows
	s.curRow, s.curCol = clampPos(s.curRow, s.curCol, rows, cols)
	s.generation++
	return nil
}

func (m *Manager) Snapshot(id, known uint64) (Snapshot, error) {
	s, err := m.get(id)
	if err != nil {
		return Snapshot{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	snap := Snapshot{
		Generation:    s.generation,
		Changed:       true,
		Cols:          s.cols,
		Rows:          s.rows,
		CursorRow:     s.curRow,
		CursorCol:     s.curCol,
		CursorVisible: s.curVisible && s.displayOffset == 0,
		Exited:        s.exited,
		Title:         s.title,
		DisplayOffset: s.displayOffset,
		ScrollbackLen: len(s.scrollback),
	}
	if known != 0 && known == s.generation {
		snap.Changed = false
		snap.Cells = []Cell{}
		return snap, nil
	}
	cells := make([]Cell, s.cols*s.rows)
	totalScroll := len(s.scrollback)
	offset := s.displayOffset
	if offset > totalScroll {
		offset = totalScroll
	}
	startIdx := totalScroll - offset
	for r := 0; r < s.rows; r++ {
		idx := startIdx + r
		var src []Cell
		if idx < totalScroll {
			src = s.scrollback[idx]
		} else {
			si := idx - totalScroll
			if si < len(s.screen) {
				src = s.screen[si]
			}
		}
		dst := cells[r*s.cols : (r+1)*s.cols]
		for c := 0; c < s.cols; c++ {
			if c < len(src) {
				dst[c] = src[c]
			} else {
				dst[c] = Cell{Ch: ' '}
			}
		}
	}
	snap.Cells = cells
	return snap, nil
}

func (m *Manager) Scroll(id uint64, lines int) error {
	s, err := m.get(id)
	if err != nil {
		return err
	}
	s.mu.Lock()
	if lines == 0 {
		s.displayOffset = 0
	} else {
		s.displayOffset += lines
		if s.displayOffset < 0 {
			s.displayOffset = 0
		}
		if s.displayOffset > len(s.scrollback) {
			s.displayOffset = len(s.scrollback)
		}
	}
	s.generation++
	s.mu.Unlock()
	return nil
}

func (m *Manager) Close(id uint64) {
	m.mu.Lock()
	s, ok := m.sessions[id]
	if ok {
		delete(m.sessions, id)
	}
	m.mu.Unlock()
	if !ok {
		return
	}
	s.mu.Lock()
	s.closed = true
	master := s.master
	cmd := s.cmd
	s.mu.Unlock()
	if master != nil {
		_ = master.Close()
	}
	killProcessGroup(cmd)
}

func (m *Manager) CloseAll() {
	m.mu.Lock()
	ids := make([]uint64, 0, len(m.sessions))
	for id := range m.sessions {
		ids = append(ids, id)
	}
	m.mu.Unlock()
	for _, id := range ids {
		m.Close(id)
	}
}
