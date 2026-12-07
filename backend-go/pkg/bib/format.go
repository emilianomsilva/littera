package bib

// Simplified CSL-style formatters for the six built-in styles
// (APA 7th, Chicago Author-Date, IEEE, ABNT, MLA 9th, Nature).
// Covers article/book/inproceedings/thesis/misc; unknown styles fall back to APA.

import (
	"strings"
)

type FormattedCitation struct {
	Key       string `json:"key"`
	Type      string `json:"type"`
	Formatted string `json:"formatted"`
	Missing   bool   `json:"missing"`
}

func NormalizeStyle(style string) string {
	s := strings.ToLower(style)
	switch {
	case strings.Contains(s, "chicago"):
		return "chicago"
	case strings.Contains(s, "ieee"):
		return "ieee"
	case strings.Contains(s, "abnt"):
		return "abnt"
	case strings.Contains(s, "mla"):
		return "mla"
	case strings.Contains(s, "nature"):
		return "nature"
	default:
		return "apa"
	}
}

type person struct {
	first string
	last  string
}

func splitAuthors(raw string) []person {
	raw = strings.ReplaceAll(raw, "\n", " ")
	parts := strings.Split(raw, " and ")
	var out []person
	for _, p := range parts {
		p = strings.TrimSpace(strings.Trim(p, "{} "))
		if p == "" || strings.EqualFold(p, "others") {
			continue
		}
		if i := strings.Index(p, ","); i >= 0 {
			out = append(out, person{first: strings.TrimSpace(p[i+1:]), last: strings.TrimSpace(p[:i])})
		} else {
			words := strings.Fields(p)
			if len(words) == 1 {
				out = append(out, person{last: words[0]})
			} else {
				out = append(out, person{first: strings.Join(words[:len(words)-1], " "), last: words[len(words)-1]})
			}
		}
	}
	return out
}

func initials(first string) string {
	var b strings.Builder
	for _, w := range strings.Fields(strings.ReplaceAll(first, ".", " ")) {
		for _, r := range w {
			if (r >= 'A' && r <= 'Z') || (r >= 'a' && r <= 'z') || r > 127 {
				b.WriteRune(r)
				b.WriteString(". ")
				break
			}
		}
	}
	return strings.TrimSpace(b.String())
}

func cleanText(s string) string {
	s = strings.ReplaceAll(s, "{", "")
	s = strings.ReplaceAll(s, "}", "")
	s = strings.ReplaceAll(s, "~", " ")
	s = strings.ReplaceAll(s, "\\&", "&")
	return strings.Join(strings.Fields(s), " ")
}

func field(e Entry, names ...string) string {
	for _, n := range names {
		if v, ok := e.Fields[n]; ok && strings.TrimSpace(v) != "" {
			return cleanText(v)
		}
	}
	return ""
}

func yearOf(e Entry) string {
	if y := field(e, "year"); y != "" {
		return y
	}
	if d := field(e, "date"); len(d) >= 4 {
		return d[:4]
	}
	return "n.d."
}

func pagesOf(e Entry) string {
	p := field(e, "pages")
	return strings.ReplaceAll(p, "--", "–")
}

func joinNames(names []string, lastSep, twoSep string) string {
	switch len(names) {
	case 0:
		return ""
	case 1:
		return names[0]
	case 2:
		return names[0] + twoSep + names[1]
	default:
		return strings.Join(names[:len(names)-1], ", ") + lastSep + names[len(names)-1]
	}
}

func apaAuthors(authors []person) string {
	var names []string
	for _, a := range authors {
		if a.first == "" {
			names = append(names, a.last)
		} else {
			names = append(names, a.last+", "+initials(a.first))
		}
	}
	if len(names) > 20 {
		names = append(names[:19], "... "+names[len(names)-1])
	}
	return joinNames(names, ", & ", ", & ")
}

func chicagoAuthors(authors []person) string {
	var names []string
	for i, a := range authors {
		full := strings.TrimSpace(a.first + " " + a.last)
		if i == 0 && a.first != "" {
			names = append(names, a.last+", "+a.first)
		} else {
			names = append(names, full)
		}
	}
	if len(names) > 10 {
		return strings.Join(names[:7], ", ") + ", et al."
	}
	return joinNames(names, ", and ", ", and ")
}

func mlaAuthors(authors []person) string {
	var names []string
	for i, a := range authors {
		if i == 0 && a.first != "" {
			names = append(names, a.last+", "+a.first)
		} else {
			names = append(names, strings.TrimSpace(a.first+" "+a.last))
		}
	}
	if len(names) > 2 {
		return names[0] + ", et al."
	}
	return joinNames(names, ", and ", ", and ")
}

func ieeeAuthors(authors []person) string {
	var names []string
	for _, a := range authors {
		if a.first == "" {
			names = append(names, a.last)
		} else {
			names = append(names, initials(a.first)+" "+a.last)
		}
	}
	if len(names) > 6 {
		return names[0] + " et al."
	}
	return joinNames(names, ", and ", " and ")
}

func abntAuthors(authors []person) string {
	var names []string
	for _, a := range authors {
		up := strings.ToUpper(a.last)
		if a.first == "" {
			names = append(names, up+".")
		} else {
			names = append(names, up+", "+initials(a.first))
		}
	}
	return strings.Join(names, "; ")
}

func natureAuthors(authors []person) string {
	var names []string
	for _, a := range authors {
		if a.first == "" {
			names = append(names, a.last)
		} else {
			names = append(names, a.last+", "+initials(a.first))
		}
	}
	if len(names) > 5 {
		return names[0] + " et al."
	}
	return strings.Join(names, ", ")
}

func venueOf(e Entry) (journal, volume, number string) {
	journal = field(e, "journal", "journaltitle")
	volume = field(e, "volume")
	number = field(e, "number")
	return journal, volume, number
}

// Format renders one entry in the requested style.
func Format(e Entry, style string) string {
	st := NormalizeStyle(style)
	rawAuthors := field(e, "author")
	if rawAuthors == "" {
		rawAuthors = field(e, "editor")
	}
	authors := splitAuthors(rawAuthors)
	title := field(e, "title")
	year := yearOf(e)
	pages := pagesOf(e)
	journal, volume, number := venueOf(e)
	publisher := field(e, "publisher")
	school := field(e, "school")
	booktitle := field(e, "booktitle")
	doi := field(e, "doi")
	url := field(e, "url", "howpublished")

	doiSuffix := ""
	if doi != "" {
		doi = strings.TrimPrefix(strings.TrimPrefix(doi, "https://doi.org/"), "http://doi.org/")
		doiSuffix = " https://doi.org/" + doi
	} else if url != "" {
		doiSuffix = " " + url
	}

	authorStr := func() string {
		switch st {
		case "chicago":
			return chicagoAuthors(authors)
		case "ieee":
			return ieeeAuthors(authors)
		case "abnt":
			return abntAuthors(authors)
		case "mla":
			return mlaAuthors(authors)
		case "nature":
			return natureAuthors(authors)
		default:
			return apaAuthors(authors)
		}
	}()
	if authorStr == "" {
		authorStr = field(e, "organization")
		if authorStr == "" {
			authorStr = title
		}
	}

	typ := strings.ToLower(e.Type)
	isThesis := typ == "phdthesis" || typ == "mastersthesis" || typ == "thesis"

	switch st {
	case "apa":
		var b strings.Builder
		b.WriteString(authorStr + " (" + year + "). " + title + ".")
		switch {
		case journal != "":
			b.WriteString(" " + journal)
			if volume != "" {
				b.WriteString(", " + volume)
			}
			if number != "" {
				b.WriteString("(" + number + ")")
			}
			if pages != "" {
				b.WriteString(", " + pages)
			}
			b.WriteString(".")
		case booktitle != "":
			b.WriteString(" In " + booktitle + ".")
			if publisher != "" {
				b.WriteString(" " + publisher + ".")
			}
		case isThesis:
			b.WriteString(" [" + thesisKind(typ) + ", " + orDefault(school, publisher) + "].")
		case publisher != "":
			b.WriteString(" " + publisher + ".")
		}
		b.WriteString(doiSuffix)
		return strings.TrimSpace(b.String())
	case "chicago":
		var b strings.Builder
		b.WriteString(authorStr + ". " + year + ". \"" + title + ".\"")
		switch {
		case journal != "":
			b.WriteString(" " + journal)
			if volume != "" {
				b.WriteString(" " + volume)
			}
			if number != "" {
				b.WriteString(" (" + number + ")")
			}
			if pages != "" {
				b.WriteString(": " + pages)
			}
			b.WriteString(".")
		case booktitle != "":
			b.WriteString(" In " + booktitle + ".")
			if publisher != "" {
				b.WriteString(" " + publisher + ".")
			}
		case isThesis:
			b.WriteString(" " + thesisKind(typ) + ", " + orDefault(school, publisher) + ".")
		case publisher != "":
			b.WriteString(" " + publisher + ".")
		}
		b.WriteString(doiSuffix)
		return strings.TrimSpace(b.String())
	case "ieee":
		var b strings.Builder
		b.WriteString(authorStr + ", \"" + title + ",\"")
		switch {
		case journal != "":
			b.WriteString(" " + journal + ",")
			if volume != "" {
				b.WriteString(" vol. " + volume + ",")
			}
			if number != "" {
				b.WriteString(" no. " + number + ",")
			}
			if pages != "" {
				b.WriteString(" pp. " + pages + ",")
			}
			b.WriteString(" " + year + ".")
		case isThesis:
			b.WriteString(" " + thesisKind(typ) + ", " + orDefault(school, publisher) + ", " + year + ".")
		default:
			if publisher != "" {
				b.WriteString(" " + publisher + ",")
			}
			b.WriteString(" " + year + ".")
		}
		b.WriteString(doiSuffix)
		return strings.TrimSpace(b.String())
	case "abnt":
		var b strings.Builder
		b.WriteString(authorStr + " " + title + ".")
		switch {
		case journal != "":
			b.WriteString(" " + journal + ",")
			if volume != "" {
				b.WriteString(" v. " + volume + ",")
			}
			if pages != "" {
				b.WriteString(" p. " + pages + ",")
			}
			b.WriteString(" " + year + ".")
		case isThesis:
			b.WriteString(" " + year + ". " + thesisKind(typ) + " – " + orDefault(school, publisher) + ".")
		default:
			if publisher != "" {
				b.WriteString(" " + publisher + ",")
			}
			b.WriteString(" " + year + ".")
		}
		b.WriteString(doiSuffix)
		return strings.TrimSpace(b.String())
	case "mla":
		var b strings.Builder
		b.WriteString(authorStr + ". \"" + title + ".\"")
		switch {
		case journal != "":
			b.WriteString(" " + journal + ",")
			if volume != "" {
				b.WriteString(" vol. " + volume + ",")
			}
			if number != "" {
				b.WriteString(" no. " + number + ",")
			}
			b.WriteString(" " + year + ",")
			if pages != "" {
				b.WriteString(" pp. " + pages + ".")
			} else {
				b.WriteString(".")
			}
		case isThesis:
			b.WriteString(" " + orDefault(school, publisher) + ", " + year + ".")
		default:
			if publisher != "" {
				b.WriteString(" " + publisher + ",")
			}
			b.WriteString(" " + year + ".")
		}
		b.WriteString(doiSuffix)
		return strings.TrimSpace(b.String())
	default: // nature
		var b strings.Builder
		b.WriteString(authorStr + ". " + title + ".")
		if journal != "" {
			b.WriteString(" " + journal)
			if volume != "" {
				b.WriteString(" " + volume)
			}
			if pages != "" {
				b.WriteString(", " + pages)
			}
			b.WriteString(" (" + year + ").")
		} else if publisher != "" || isThesis {
			b.WriteString(" " + orDefault(publisher, school) + " (" + year + ").")
		} else {
			b.WriteString(" (" + year + ").")
		}
		b.WriteString(doiSuffix)
		return strings.TrimSpace(b.String())
	}
}

func thesisKind(typ string) string {
	if typ == "phdthesis" {
		return "PhD thesis"
	}
	return "Master's thesis"
}

func orDefault(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

// FormatCitations formats keys in order; unknown keys come back Missing.
func FormatCitations(entries []Entry, keys []string, style string) []FormattedCitation {
	byKey := map[string]Entry{}
	for _, e := range entries {
		if _, ok := byKey[e.Key]; !ok {
			byKey[e.Key] = e
		}
	}
	out := make([]FormattedCitation, 0, len(keys))
	seen := map[string]bool{}
	for _, k := range keys {
		if seen[k] {
			continue
		}
		seen[k] = true
		if e, ok := byKey[k]; ok {
			out = append(out, FormattedCitation{Key: k, Type: strings.ToLower(e.Type), Formatted: Format(e, style)})
		} else {
			out = append(out, FormattedCitation{Key: k, Missing: true, Formatted: "[@" + k + " — not in bibliography]"})
		}
	}
	return out
}
