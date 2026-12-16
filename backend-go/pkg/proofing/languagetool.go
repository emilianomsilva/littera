package proofing

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type WritingIssue struct {
	Line        int      `json:"line"`
	Column      int      `json:"column"`
	Length      int      `json:"length"`
	Message     string   `json:"message"`
	Suggestions []string `json:"suggestions"`
}

const maxLTBytes = 20 * 1024
const maxLTIssues = 100

type ltResponse struct {
	Matches []struct {
		Message      string `json:"message"`
		ShortMessage string `json:"shortMessage"`
		Offset       int    `json:"offset"`
		Length       int    `json:"length"`
		Replacements []struct {
			Value string `json:"value"`
		} `json:"replacements"`
	} `json:"matches"`
}

// LanguageToolCheck queries a local LanguageTool server
// (http://localhost:8081/v2/check). Offline-first: unreachable server
// yields an empty list, never an error to the UI.
func LanguageToolCheck(text, lang string) []WritingIssue {
	out := []WritingIssue{}
	if strings.TrimSpace(text) == "" {
		return out
	}
	text = clipUTF8(text, maxLTBytes)
	form := url.Values{}
	form.Set("text", text)
	form.Set("language", ltLang(lang))
	form.Set("enabledOnly", "false")
	client := http.Client{Timeout: 8 * time.Second}
	resp, err := client.PostForm("http://localhost:8081/v2/check", form)
	if err != nil {
		return out
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return out
	}
	var decoded ltResponse
	if err := json.NewDecoder(resp.Body).Decode(&decoded); err != nil {
		return out
	}
	// LanguageTool reports character (rune) offsets; precompute rune line starts.
	lineStarts := []int{0}
	runeIdx := 0
	for _, r := range text {
		runeIdx++
		if r == '\n' {
			lineStarts = append(lineStarts, runeIdx)
		}
	}
	toLineCol := func(off int) (int, int) {
		if off < 0 {
			off = 0
		}
		if off > runeIdx {
			off = runeIdx
		}
		lo, hi := 0, len(lineStarts)-1
		for lo < hi {
			mid := (lo + hi + 1) / 2
			if lineStarts[mid] <= off {
				lo = mid
			} else {
				hi = mid - 1
			}
		}
		return lo + 1, (off - lineStarts[lo]) + 1
	}
	for _, m := range decoded.Matches {
		if len(out) >= maxLTIssues {
			break
		}
		msg := strings.TrimSpace(m.ShortMessage)
		if msg == "" {
			msg = strings.TrimSpace(m.Message)
		}
		if msg == "" {
			msg = "Style suggestion"
		}
		line, col := toLineCol(m.Offset)
		var suggs []string
		for _, r := range m.Replacements {
			if strings.TrimSpace(r.Value) != "" {
				suggs = append(suggs, r.Value)
			}
			if len(suggs) >= 5 {
				break
			}
		}
		out = append(out, WritingIssue{Line: line, Column: col, Length: m.Length, Message: msg, Suggestions: suggs})
	}
	return out
}

func ltLang(lang string) string {
	l := strings.ToLower(strings.TrimSpace(lang))
	switch {
	case strings.HasPrefix(l, "pt"):
		return "pt-BR"
	case strings.HasPrefix(l, "es"):
		return "es"
	case strings.HasPrefix(l, "de"):
		return "de-DE"
	case strings.HasPrefix(l, "fr"):
		return "fr"
	default:
		return "en-US"
	}
}
