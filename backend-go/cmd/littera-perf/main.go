// Command littera-perf is a small, dependency-free performance harness for the
// Littera Go backend. It exercises only public package APIs so the same source
// compiles against the pre-optimization baseline and later backend revisions.
//
// Usage (from backend-go/):
//
//	go run ./cmd/littera-perf
//	go run ./cmd/littera-perf -only session,window
//	go run ./cmd/littera-perf -only search,analysis
//	go run ./cmd/littera-perf -only markdown,typst,pty
//
// Modes:
//
//	session   - 20 docs (~100 KB each), 15 DocSync calls with one changed doc,
//	            reports avg/max ms and session-v1.json size
//	window    - 20 WindowState calls with typical pane state, reports avg/max ms
//	search    - 1000-file synthetic workspace (~2 KB each), 3 Search calls,
//	            reports avg ms, filesSearched, matches
//	analysis  - TagsList, Graph and BibKeys on the synthetic search workspace
//	markdown  - 3 MarkdownRender calls on a ~100 KB markdown document
//	typst     - 3 TypstSvg calls on a ~2 KB Typst document (skipped if typst
//	            is not on PATH)
//	pty       - 20 PtySnapshot(id, 0) calls on an 80x24 PTY (skipped if PTY
//	            creation fails), reports avg ms and marshaled JSON payload size
//
// All timings are wall-clock times from this machine. Temporary files are
// created under the OS temp directory and removed on exit.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"littera-go/pkg/core"
	"littera-go/pkg/store"
)

const (
	docCount         = 20
	docSize          = 100 * 1024
	syncCalls        = 15
	windowStateCalls = 20
	searchFileCount  = 1000
	searchFileSize   = 2048
	searchGroupCount = 20
	searchCalls      = 3
	markdownSize     = 100 * 1024
	typstCalls       = 3
	ptyCalls         = 20
	ptyCols          = 80
	ptyRows          = 24
)

var allModes = []string{"session", "window", "search", "analysis", "markdown", "typst", "pty"}

const docChunk = "Littera stores every note as plain Markdown on disk. This synthetic paragraph exists to give the session persistence path realistic text to serialize, hash, and write. Writing latency, search indexing, and preview rendering all need representative workloads.\n\n"

const noteFiller = "Plain filler sentence about notes, folders, typography, and writing flow. The rest of this paragraph keeps the synthetic note close to two kilobytes so workspace scans have a representative amount of content to read.\n"

func main() {
	var only string
	flag.StringVar(&only, "only", "all", "comma-separated modes: all, session, window, search, analysis, markdown, typst, pty")
	flag.Parse()

	selected, err := parseModes(only)
	if err != nil {
		fmt.Fprintf(os.Stderr, "littera-perf: %v\n", err)
		os.Exit(2)
	}

	fmt.Printf("littera-perf  go=%s  os=%s/%s  cpu=%d  time=%s\n\n",
		runtime.Version(), runtime.GOOS, runtime.GOARCH, runtime.NumCPU(), time.Now().Format(time.RFC3339))

	failed := false
	run := func(label string, fn func() error) {
		if err := fn(); err != nil {
			fmt.Fprintf(os.Stderr, "[%s] error: %v\n", label, err)
			failed = true
		}
	}

	if selected["session"] {
		run("session", runSessionSync)
	}
	if selected["window"] {
		run("window", runWindowState)
	}
	if selected["search"] || selected["analysis"] {
		if err := withSyntheticWorkspace(func(svc *core.Service, root string) error {
			if selected["search"] {
				if err := runSearch(svc, root); err != nil {
					return err
				}
			}
			if selected["analysis"] {
				if err := runAnalysis(svc, root); err != nil {
					return err
				}
			}
			return nil
		}); err != nil {
			fmt.Fprintf(os.Stderr, "[search/analysis] error: %v\n", err)
			failed = true
		}
	}
	if selected["markdown"] {
		run("markdown", runMarkdown)
	}
	if selected["typst"] {
		run("typst", runTypst)
	}
	if selected["pty"] {
		run("pty", runPty)
	}

	if failed {
		os.Exit(1)
	}
}

func parseModes(spec string) (map[string]bool, error) {
	out := map[string]bool{}
	for _, raw := range strings.Split(spec, ",") {
		name := strings.ToLower(strings.TrimSpace(raw))
		if name == "" {
			continue
		}
		if name == "all" {
			for _, m := range allModes {
				out[m] = true
			}
			continue
		}
		valid := false
		for _, m := range allModes {
			if m == name {
				valid = true
				break
			}
		}
		if !valid {
			return nil, fmt.Errorf("unknown mode %q (valid: all, %s)", raw, strings.Join(allModes, ", "))
		}
		out[name] = true
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("no modes selected")
	}
	return out, nil
}

func withTempService(prefix string, fn func(svc *core.Service, st *store.Store, dir string) error) error {
	dir, err := os.MkdirTemp("", prefix)
	if err != nil {
		return err
	}
	st := store.Load(filepath.Join(dir, "session-v1.json"))
	svc := core.NewService(st)
	defer func() {
		svc.Shutdown()
		_ = os.RemoveAll(dir)
	}()
	return fn(svc, st, dir)
}

func runSessionSync() error {
	return withTempService("littera-perf-session-*", func(svc *core.Service, st *store.Store, dir string) error {
		ws := filepath.Join(dir, "workspace")
		if err := os.MkdirAll(ws, 0755); err != nil {
			return err
		}
		if _, err := svc.WorkspaceOpen(ws, "main"); err != nil {
			return fmt.Errorf("WorkspaceOpen: %w", err)
		}

		docs := make([]store.Document, 0, docCount)
		for i := 0; i < docCount; i++ {
			p := filepath.Join(ws, fmt.Sprintf("doc-%02d.md", i))
			content := sizedContent(fmt.Sprintf("# Document %02d\n\n", i), docChunk, docSize)
			if err := os.WriteFile(p, []byte(content), 0644); err != nil {
				return err
			}
			d, err := svc.DocOpen(p, "main")
			if err != nil {
				return fmt.Errorf("DocOpen %s: %w", p, err)
			}
			if d == nil {
				return fmt.Errorf("DocOpen %s: returned nil document", p)
			}
			docs = append(docs, *d)
		}

		target := docs[0]
		durations := make([]time.Duration, 0, syncCalls)
		for i := 0; i < syncCalls; i++ {
			target.Text = sizedContent(fmt.Sprintf("# Document 00 revision %d\n\n", i+1), docChunk, docSize)
			target.Revision++
			start := time.Now()
			err := svc.DocSync([]store.Document{target}, "main")
			elapsed := time.Since(start)
			if err != nil {
				return fmt.Errorf("DocSync call %d: %w", i+1, err)
			}
			durations = append(durations, elapsed)
		}

		// Shutdown flushes pending async persistence (idempotent; the deferred
		// call above is then a no-op) so the on-disk session reflects the last sync.
		svc.Shutdown()
		avg, max := avgMax(durations)
		info, err := os.Stat(st.SessionPath)
		if err != nil {
			return fmt.Errorf("stat session: %w", err)
		}

		fmt.Printf("[session-sync]\n")
		fmt.Printf("  docs: %d x %d bytes\n", docCount, docSize)
		fmt.Printf("  changed-doc sync calls: %d\n", syncCalls)
		fmt.Printf("  avg: %.3f ms\n", avg)
		fmt.Printf("  max: %.3f ms\n", max)
		fmt.Printf("  session-v1.json size: %s\n\n", bytesHuman(info.Size()))
		return nil
	})
}

func runWindowState() error {
	return withTempService("littera-perf-window-*", func(svc *core.Service, _ *store.Store, dir string) error {
		ws := filepath.Join(dir, "workspace")
		if err := os.MkdirAll(ws, 0755); err != nil {
			return err
		}
		if _, err := svc.WorkspaceOpen(ws, "main"); err != nil {
			return fmt.Errorf("WorkspaceOpen: %w", err)
		}

		theme := "paper"
		language := "en-US"
		goal := 800
		pane := store.PaneState{
			SidebarOpen:        boolPtr(true),
			SidebarCollapsed:   boolPtr(false),
			SidebarWidth:       280,
			SidebarTab:         "files",
			LeftMode:           "editor",
			FileManagerMode:    "tree",
			SelectedFolder:     ws,
			ViewerOpen:         boolPtr(true),
			EditorRatio:        0.56,
			ViewerZoom:         100,
			DarkPage:           boolPtr(false),
			ReadingMode:        boolPtr(false),
			InspectorOpen:      boolPtr(true),
			InspectorCollapsed: boolPtr(false),
			InspectorWidth:     320,
			InspectorTab:       "outline",
			DrawerOpen:         boolPtr(false),
			DrawerCollapsed:    boolPtr(true),
			DrawerHeight:       220,
			DrawerTab:          "terminal",
			RibbonCollapsed:    boolPtr(false),
			CslStyle:           "apa",
			ShowStatusbar:      boolPtr(true),
			EditorFontSize:     16,
			EditorMaxWidth:     760,
			FileSort:           "name",
			Typewriter:         boolPtr(false),
			FocusMode:          boolPtr(false),
		}
		args := core.WindowStateArgs{
			ActiveID:    "doc-1",
			Workspace:   &ws,
			Workspaces:  []string{ws},
			Window:      "main",
			ThemeID:     &theme,
			Language:    &language,
			OpenTabs:    []string{"doc-1", "doc-2"},
			PaneState:   &pane,
			WritingGoal: &goal,
		}

		durations := make([]time.Duration, 0, windowStateCalls)
		for i := 0; i < windowStateCalls; i++ {
			start := time.Now()
			err := svc.WindowState(args)
			elapsed := time.Since(start)
			if err != nil {
				return fmt.Errorf("WindowState call %d: %w", i+1, err)
			}
			durations = append(durations, elapsed)
		}

		avg, max := avgMax(durations)
		fmt.Printf("[window-state]\n")
		fmt.Printf("  calls: %d\n", windowStateCalls)
		fmt.Printf("  avg: %.3f ms\n", avg)
		fmt.Printf("  max: %.3f ms\n\n", max)
		return nil
	})
}

func withSyntheticWorkspace(fn func(svc *core.Service, root string) error) error {
	dir, err := os.MkdirTemp("", "littera-perf-search-*")
	if err != nil {
		return err
	}
	st := store.Load(filepath.Join(dir, "session-v1.json"))
	svc := core.NewService(st)
	defer func() {
		svc.Shutdown()
		_ = os.RemoveAll(dir)
	}()

	root := filepath.Join(dir, "workspace")
	if err := generateSyntheticWorkspace(root); err != nil {
		return err
	}
	if _, err := svc.WorkspaceOpen(root, "main"); err != nil {
		return fmt.Errorf("WorkspaceOpen: %w", err)
	}
	return fn(svc, root)
}

func generateSyntheticWorkspace(root string) error {
	perGroup := searchFileCount / searchGroupCount
	for g := 0; g < searchGroupCount; g++ {
		if err := os.MkdirAll(filepath.Join(root, fmt.Sprintf("group-%02d", g)), 0755); err != nil {
			return err
		}
	}
	for i := 0; i < searchFileCount; i++ {
		group := i / perGroup
		dir := filepath.Join(root, fmt.Sprintf("group-%02d", group))
		name := fmt.Sprintf("note-%04d.md", i)
		content := syntheticNote(i, group)
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0644); err != nil {
			return err
		}
	}
	return nil
}

func syntheticNote(i, group int) string {
	nextA := (i + 1) % searchFileCount
	nextB := (i + 7) % searchFileCount
	header := fmt.Sprintf(`---
title: Note %04d
tags: [research, writing, group-%02d]
---

# Note %04d

This note mentions performance and latency in Littera.

Links: [[note-%04d]] [[note-%04d]]

#research #writing #group-%02d

`, i, group, i, nextA, nextB, group)
	return sizedContent(header, noteFiller, searchFileSize)
}

func runSearch(svc *core.Service, root string) error {
	durations := make([]time.Duration, 0, searchCalls)
	filesSearched := 0
	matchCount := 0
	truncated := false
	for i := 0; i < searchCalls; i++ {
		start := time.Now()
		res, err := svc.Search(core.SearchArgs{
			Root:   root,
			Query:  "performance",
			Window: "main",
		})
		elapsed := time.Since(start)
		if err != nil {
			return fmt.Errorf("Search call %d: %w", i+1, err)
		}
		durations = append(durations, elapsed)
		filesSearched = res.FilesSearched
		matchCount = len(res.Matches)
		truncated = res.Truncated
	}

	avg, max := avgMax(durations)
	fmt.Printf("[search]\n")
	fmt.Printf("  workspace: %d files x %d bytes (%d dirs)\n", searchFileCount, searchFileSize, searchGroupCount)
	fmt.Printf("  query: \"performance\" (case-insensitive)\n")
	fmt.Printf("  calls: %d\n", searchCalls)
	fmt.Printf("  avg: %.3f ms\n", avg)
	fmt.Printf("  max: %.3f ms\n", max)
	fmt.Printf("  filesSearched: %d\n", filesSearched)
	fmt.Printf("  matches: %d\n", matchCount)
	fmt.Printf("  truncated: %v\n\n", truncated)
	return nil
}

func runAnalysis(svc *core.Service, root string) error {
	fmt.Printf("[analysis]\n")
	fmt.Printf("  workspace: %d files x %d bytes\n", searchFileCount, searchFileSize)

	start := time.Now()
	tags, err := svc.TagsList(root)
	tagMs := msSince(start)
	if err != nil {
		return fmt.Errorf("TagsList: %w", err)
	}
	fmt.Printf("  tagsList: %.3f ms (unique tags: %d)\n", tagMs, len(tags))

	start = time.Now()
	graph, err := svc.Graph(root)
	graphMs := msSince(start)
	if err != nil {
		return fmt.Errorf("Graph: %w", err)
	}
	fmt.Printf("  graph: %.3f ms (nodes: %d, links: %d, filesScanned: %d, truncated: %v)\n",
		graphMs, len(graph.Nodes), len(graph.Links), graph.FilesScanned, graph.Truncated)

	start = time.Now()
	keys, err := svc.BibKeys(root)
	bibMs := msSince(start)
	if err != nil {
		return fmt.Errorf("BibKeys: %w", err)
	}
	fmt.Printf("  bibKeys: %.3f ms (keys: %d)\n\n", bibMs, len(keys))
	return nil
}

func runMarkdown() error {
	return withTempService("littera-perf-markdown-*", func(svc *core.Service, _ *store.Store, _ string) error {
		content := makeMarkdownDoc(markdownSize)
		durations := make([]time.Duration, 0, 3)
		outputBytes := 0
		for i := 0; i < 3; i++ {
			start := time.Now()
			out, err := svc.MarkdownRender(content)
			elapsed := time.Since(start)
			if err != nil {
				return fmt.Errorf("MarkdownRender call %d: %w", i+1, err)
			}
			durations = append(durations, elapsed)
			outputBytes = len(out)
		}
		avg, _ := avgMax(durations)
		fmt.Printf("[markdown]\n")
		fmt.Printf("  input bytes: %d\n", len(content))
		fmt.Printf("  calls: %d\n", len(durations))
		fmt.Printf("  avg: %.3f ms\n", avg)
		fmt.Printf("  output bytes: %d\n\n", outputBytes)
		return nil
	})
}

func runTypst() error {
	return withTempService("littera-perf-typst-*", func(svc *core.Service, _ *store.Store, _ string) error {
		status := svc.TypstStatus()
		if !status.Available {
			fmt.Printf("[typst]\n")
			fmt.Printf("  skipped: typst binary not available on PATH\n\n")
			return nil
		}
		version := "unknown"
		if status.Version != nil {
			version = *status.Version
		}
		content := makeTypstDoc(2048)
		durations := make([]time.Duration, 0, typstCalls)
		svgBytes := 0
		diagCount := 0
		for i := 0; i < typstCalls; i++ {
			start := time.Now()
			res, err := svc.TypstSvg("", content)
			elapsed := time.Since(start)
			if err != nil {
				return fmt.Errorf("TypstSvg call %d: %w", i+1, err)
			}
			durations = append(durations, elapsed)
			svgBytes = len(res.SVG)
			diagCount = len(res.Diagnostics)
		}
		avg, _ := avgMax(durations)
		fmt.Printf("[typst]\n")
		fmt.Printf("  version: %s\n", version)
		fmt.Printf("  input bytes: %d\n", len(content))
		fmt.Printf("  calls: %d\n", len(durations))
		fmt.Printf("  avg: %.3f ms\n", avg)
		fmt.Printf("  svg bytes: %d\n", svgBytes)
		fmt.Printf("  diagnostics: %d\n\n", diagCount)
		return nil
	})
}

func runPty() error {
	return withTempService("littera-perf-pty-*", func(svc *core.Service, _ *store.Store, _ string) error {
		id, err := svc.PtyCreate(nil, ptyCols, ptyRows)
		if err != nil {
			fmt.Printf("[pty]\n")
			fmt.Printf("  skipped: could not create PTY: %v\n\n", err)
			return nil
		}
		// Give the interactive shell a moment to render a prompt.
		time.Sleep(250 * time.Millisecond)

		durations := make([]time.Duration, 0, ptyCalls)
		var last core.PtySnapshot
		for i := 0; i < ptyCalls; i++ {
			start := time.Now()
			snap, snapErr := svc.PtySnapshot(id, 0)
			elapsed := time.Since(start)
			if snapErr != nil {
				return fmt.Errorf("PtySnapshot call %d: %w", i+1, snapErr)
			}
			durations = append(durations, elapsed)
			last = snap
		}
		payload, err := json.Marshal(last)
		if err != nil {
			return fmt.Errorf("marshal snapshot: %w", err)
		}
		avg, max := avgMax(durations)
		fmt.Printf("[pty]\n")
		fmt.Printf("  size: %dx%d (%d cells)\n", last.Cols, last.Rows, len(last.Cells))
		fmt.Printf("  calls: %d\n", ptyCalls)
		fmt.Printf("  avg: %.3f ms\n", avg)
		fmt.Printf("  max: %.3f ms\n", max)
		fmt.Printf("  snapshot JSON size: %s\n", bytesHuman(int64(len(payload))))
		fmt.Printf("  non-blank cells: %d/%d\n\n", countNonBlank(last), len(last.Cells))
		return nil
	})
}

func sizedContent(header, chunk string, size int) string {
	var b strings.Builder
	b.Grow(size + len(chunk))
	b.WriteString(header)
	for b.Len() < size {
		b.WriteString(chunk)
	}
	return b.String()[:size]
}

func makeMarkdownDoc(target int) string {
	var b strings.Builder
	b.Grow(target + 1024)
	b.WriteString("# Performance probe\n\n")
	for i := 0; b.Len() < target; i++ {
		fmt.Fprintf(&b, "## Section %d\n\n", i)
		b.WriteString("This paragraph tests **bold**, *italic*, `code`, a [link](https://example.com), a [[wikilink|alias]], and a #tag. Typographer quotes -- and --- as well as an ellipsis...\n\n")
		b.WriteString("- first list item\n- second list item\n- third list item\n\n")
		b.WriteString("```go\nfunc probe() int { return 42 }\n```\n\n")
		b.WriteString("| column a | column b |\n| --- | --- |\n| value 1 | value 2 |\n\n")
	}
	return b.String()
}

func makeTypstDoc(target int) string {
	var b strings.Builder
	b.Grow(target + 512)
	b.WriteString("#set page(width: 15cm, height: 22cm, margin: 2cm)\n")
	b.WriteString("#set text(size: 11pt)\n")
	b.WriteString("#set par(justify: true)\n\n")
	b.WriteString("= Littera Performance Probe\n\n")
	b.WriteString("This document is a small synthetic Typst sample used to measure SVG preview compilation latency.\n\n")
	b.WriteString("== Features\n\n")
	b.WriteString("- *Bold*, _italic_, and `inline code`\n")
	b.WriteString("- A #link(\"https://example.com\")[link]\n")
	b.WriteString("- Math below\n\n")
	b.WriteString("$ sum_(i=1)^n i = (n (n + 1)) / 2 $\n\n")
	b.WriteString("#let note(body) = block(fill: luma(240), inset: 8pt, radius: 2pt, body)\n")
	b.WriteString("#note[A short callout block for visual layout variety.]\n\n")
	for i := 0; b.Len() < target; i++ {
		fmt.Fprintf(&b, "== Paragraph %d\n\nLittera measures streaming preview compilation, markdown rendering, and workspace analysis so that typing latency stays bounded while the workspace grows.\n\n", i)
	}
	return b.String()
}

func avgMax(durations []time.Duration) (avgMs, maxMs float64) {
	if len(durations) == 0 {
		return 0, 0
	}
	var total time.Duration
	max := durations[0]
	for _, d := range durations {
		total += d
		if d > max {
			max = d
		}
	}
	avgMs = float64(total) / float64(time.Millisecond) / float64(len(durations))
	maxMs = float64(max) / float64(time.Millisecond)
	return avgMs, maxMs
}

func msSince(start time.Time) float64 {
	return float64(time.Since(start)) / float64(time.Millisecond)
}

func bytesHuman(n int64) string {
	switch {
	case n >= 1024*1024:
		return fmt.Sprintf("%d bytes (%.2f MiB)", n, float64(n)/(1024*1024))
	case n >= 1024:
		return fmt.Sprintf("%d bytes (%.1f KiB)", n, float64(n)/1024)
	default:
		return fmt.Sprintf("%d bytes", n)
	}
}

func countNonBlank(snap core.PtySnapshot) int {
	n := 0
	for _, c := range snap.Cells {
		if c.Ch != " " && c.Ch != "" {
			n++
		}
	}
	return n
}

func boolPtr(v bool) *bool { return &v }
