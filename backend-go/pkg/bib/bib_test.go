package bib

import (
	"strings"
	"testing"
)

const sample = `
@article{doe2024,
  author = {Doe, Jane and Smith, John Q.},
  title = {A {Study} of Things},
  journal = {Journal of Tests},
  year = {2024},
  volume = {3},
  number = {2},
  pages = {10--20},
  doi = {10.1000/test}
}

@book{knuth1997,
  author = {Donald E. Knuth},
  title = {The Art of Computer Programming},
  publisher = {Addison-Wesley},
  year = {1997}
}

@comment{ignored}

@misc{web2020,
  author = {Web Author},
  title = {Some Page},
  year = {2020},
  howpublished = {https://example.com}
}
`

func TestParse(t *testing.T) {
	entries := Parse(sample)
	if len(entries) != 3 {
		t.Fatalf("parsed %d entries, want 3", len(entries))
	}
	if entries[0].Key != "doe2024" || entries[0].Type != "article" {
		t.Fatalf("first entry = %+v", entries[0])
	}
	if entries[0].Fields["volume"] != "3" {
		t.Fatalf("volume = %q", entries[0].Fields["volume"])
	}
}

func TestFormatStyles(t *testing.T) {
	entries := Parse(sample)
	byKey := map[string]Entry{}
	for _, e := range entries {
		byKey[e.Key] = e
	}
	apa := Format(byKey["doe2024"], "APA 7th")
	for _, want := range []string{"Doe", "Smith", "2024", "Journal of Tests", "10–20", "doi.org"} {
		if !strings.Contains(apa, want) {
			t.Errorf("APA missing %q in %q", want, apa)
		}
	}
	ieee := Format(byKey["knuth1997"], "IEEE")
	if !strings.Contains(ieee, "D. E. Knuth") || !strings.Contains(ieee, "1997") {
		t.Errorf("IEEE bad: %q", ieee)
	}
	abnt := Format(byKey["knuth1997"], "ABNT")
	if !strings.Contains(abnt, "KNUTH") {
		t.Errorf("ABNT bad: %q", abnt)
	}
	nature := Format(byKey["doe2024"], "Nature")
	if !strings.Contains(nature, "2024") {
		t.Errorf("Nature bad: %q", nature)
	}
	// unknown style falls back to APA
	if Format(byKey["doe2024"], "???") != Format(byKey["doe2024"], "apa") {
		t.Errorf("fallback mismatch")
	}
}

func TestFormatCitationsMissing(t *testing.T) {
	entries := Parse(sample)
	out := FormatCitations(entries, []string{"web2020", "doe2024", "nope"}, "apa")
	if len(out) != 3 || out[0].Key != "web2020" || out[1].Key != "doe2024" || !out[2].Missing {
		t.Fatalf("order/missing handling = %+v", out)
	}
	if !strings.Contains(out[0].Formatted, "https://example.com") {
		t.Fatalf("expected URL in formatted misc entry, got %q", out[0].Formatted)
	}
}
