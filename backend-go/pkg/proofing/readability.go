package proofing

import (
	"math"
	"strings"
	"unicode"
)

type Readability struct {
	Words     int     `json:"words"`
	Sentences int     `json:"sentences"`
	Flesch    float64 `json:"flesch"`
	Grade     float64 `json:"grade"`
}

// countSyllables is a vowel-group heuristic (EN/PT friendly enough for a
// reading-ease estimate): silent trailing e, minimum one per word.
func countSyllables(word string) int {
	w := strings.ToLower(strings.Trim(word, " \t\n\r.,;:!?()[]{}\"'"))
	if w == "" {
		return 0
	}
	vowels := "aeiouyàáâãéêíóôõúü"
	n := 0
	prevVowel := false
	for _, r := range w {
		isV := strings.ContainsRune(vowels, r)
		if isV && !prevVowel {
			n++
		}
		prevVowel = isV
	}
	if strings.HasSuffix(w, "e") && n > 1 {
		n--
	}
	if strings.HasSuffix(w, "es") || strings.HasSuffix(w, "ed") {
		if n > 1 {
			n--
		}
	}
	if n == 0 {
		return 1
	}
	return n
}

// ReadabilityScores computes Flesch Reading Ease (0-100, higher = easier)
// and Flesch-Kincaid grade level over words/sentences/syllables.
func ReadabilityScores(text string) Readability {
	res := Readability{}
	words := strings.FieldsFunc(text, func(r rune) bool {
		return unicode.IsSpace(r)
	})
	clean := make([]string, 0, len(words))
	syll := 0
	for _, w := range words {
		t := strings.Trim(w, ".,;:!?()[]{}\"'“”‘’—–-…")
		if t == "" {
			continue
		}
		clean = append(clean, t)
		syll += countSyllables(t)
	}
	res.Words = len(clean)
	sent := 0
	for _, r := range text {
		if r == '.' || r == '!' || r == '?' {
			sent++
		}
	}
	if sent == 0 && res.Words > 0 {
		sent = 1
	}
	res.Sentences = sent
	if res.Words == 0 {
		return res
	}
	wps := float64(res.Words) / float64(sent)
	spw := float64(syll) / float64(res.Words)
	res.Flesch = math.Round((206.835-1.015*wps-84.6*spw)*10) / 10
	if res.Flesch > 100 {
		res.Flesch = 100
	}
	if res.Flesch < 0 {
		res.Flesch = 0
	}
	res.Grade = math.Round((0.39*wps+11.8*spw-15.59)*10) / 10
	return res
}
