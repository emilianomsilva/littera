package markdown

import (
	"strings"
	"testing"
	"time"
)

func TestLinkifyLargeCodeBlockIsLinear(t *testing.T) {
	input := "<pre><code>" + strings.Repeat("<span>fmt.Println(&quot;hi&quot;)</span>\n", 12000) + "</code></pre><p>#tag [[Note]]</p>"
	start := time.Now()
	out := LinkifyHTML(input)
	if elapsed := time.Since(start); elapsed > 500*time.Millisecond {
		t.Fatalf("LinkifyHTML took %v on %d bytes (expected linear-time handling)", elapsed, len(input))
	}
	if strings.Contains(out, `data-tag="hi"`) {
		t.Fatalf("unexpected linkification inside code")
	}
	if !strings.Contains(out, `class="tag" data-tag="tag"`) {
		t.Fatalf("tag after code block was not linkified")
	}
	if !strings.Contains(out, `data-target="Note"`) {
		t.Fatalf("wikilink after code block was not linkified")
	}
}

func TestLinkifySkipsMixedCaseClosingTag(t *testing.T) {
	out := LinkifyHTML("<PRE>#notatag</PRE><p>#tag</p>")
	if strings.Contains(out, `data-tag="notatag"`) {
		t.Fatalf("tag inside pre block should be skipped: %s", out)
	}
	if !strings.Contains(out, `data-tag="tag"`) {
		t.Fatalf("tag outside pre block should be linkified: %s", out)
	}
}

func TestSanitizeLinksStripsJavascript(t *testing.T) {
	out := SanitizeLinks(`<a href="JaVaScRiPt:alert(1)">x</a>`)
	if strings.Contains(strings.ToLower(out), "javascript:") {
		t.Fatalf("unsafe URL kept: %s", out)
	}
}
