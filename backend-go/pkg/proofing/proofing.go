package proofing

// Writing review backend: spellcheck via host hunspell/aspell (same
// "host binary" pattern as typst/pandoc), local LanguageTool HTTP client,
// and pure-Go readability scores.

import (
	"bytes"
	"net/http"
	"os/exec"
	"strings"
	"time"

	"littera-go/pkg/host"
)

type SpellIssue struct {
	Word        string   `json:"word"`
	Suggestions []string `json:"suggestions"`
}

type ProofStatus struct {
	Hunspell     bool `json:"hunspell"`
	Aspell       bool `json:"aspell"`
	LanguageTool bool `json:"languageTool"`
}

const maxSpellBytes = 200 * 1024
const maxSpellIssues = 200

// Status probes the optional proofing backends (fast, bounded).
func Status() ProofStatus {
	st := ProofStatus{}
	if _, err := host.LookupBin("hunspell"); err == nil {
		st.Hunspell = true
	}
	if _, err := host.LookupBin("aspell"); err == nil {
		st.Aspell = true
	}
	st.LanguageTool = languageToolAlive()
	return st
}

func languageToolAlive() bool {
	client := http.Client{Timeout: 1500 * time.Millisecond}
	resp, err := client.Get("http://localhost:8081/v2/languages")
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode == 200
}

// SpellCheck returns misspelled words with suggestions. Text is capped;
// output is capped at maxSpellIssues entries.
func SpellCheck(text, lang string) []SpellIssue {
	text = clipUTF8(text, maxSpellBytes)
	if out, err := runHunspell(text, lang); err == nil {
		return out
	}
	if out, err := runAspell(text, lang); err == nil {
		return out
	}
	return []SpellIssue{}
}

func dictFor(lang string) string {
	l := strings.ToLower(strings.TrimSpace(lang))
	if strings.HasPrefix(l, "pt") {
		return "pt_BR"
	}
	if strings.HasPrefix(l, "es") {
		return "es_ES"
	}
	if strings.HasPrefix(l, "de") {
		return "de_DE"
	}
	if strings.HasPrefix(l, "fr") {
		return "fr_FR"
	}
	return "en_US"
}

func runHunspell(text, lang string) ([]SpellIssue, error) {
	bin, err := host.LookupBin("hunspell")
	if err != nil {
		return nil, err
	}
	cmd := exec.Command(bin, "-a", "-d", dictFor(lang))
	cmd.Stdin = strings.NewReader(text)
	var out bytes.Buffer
	cmd.Stdout = &out
	if err := cmd.Run(); err != nil {
		return nil, err
	}
	return parsePipeOutput(out.String()), nil
}

func runAspell(text, lang string) ([]SpellIssue, error) {
	bin, err := host.LookupBin("aspell")
	if err != nil {
		return nil, err
	}
	cmd := exec.Command(bin, "-a", "--lang="+aspellLang(lang))
	cmd.Stdin = strings.NewReader(text)
	var out bytes.Buffer
	cmd.Stdout = &out
	if err := cmd.Run(); err != nil {
		return nil, err
	}
	return parsePipeOutput(out.String()), nil
}

func aspellLang(lang string) string {
	l := strings.ToLower(strings.TrimSpace(lang))
	if strings.HasPrefix(l, "pt") {
		return "pt_BR"
	}
	return "en"
}

// parsePipeOutput parses hunspell/aspell pipe mode:
// "& word count offset: sugg, ..." | "# word offset" | "*"|"+..." (skip).
// Offsets are per input line; we only need word identity (frontend decorates
// every occurrence), so line tracking is unnecessary.
func parsePipeOutput(out string) []SpellIssue {
	var res []SpellIssue
	seen := map[string]bool{}
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimRight(line, "\r")
		if line == "" || line[0] == '*' || line[0] == '+' || line[0] == '-' {
			continue
		}
		if line[0] != '&' && line[0] != '#' {
			continue
		}
		fields := strings.SplitN(line, " ", 4)
		if len(fields) < 3 {
			continue
		}
		word := fields[1]
		if seen[strings.ToLower(word)] || len(res) >= maxSpellIssues {
			continue
		}
		seen[strings.ToLower(word)] = true
		var suggs []string
		if line[0] == '&' {
			if i := strings.Index(line, ":"); i >= 0 {
				for _, s := range strings.Split(line[i+1:], ",") {
					s = strings.TrimSpace(s)
					if s != "" {
						suggs = append(suggs, s)
					}
					if len(suggs) >= 5 {
						break
					}
				}
			}
		}
		res = append(res, SpellIssue{Word: word, Suggestions: suggs})
	}
	return res
}
