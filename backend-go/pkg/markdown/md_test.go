package markdown

import (
	"strings"
	"testing"
)

func TestRenderSanitizesAndLinkifies(t *testing.T) {
	src := "# Title\n\nSee [[Note A|Alias]] and #pkm and [bad](javascript:alert(1)) and [url](https://example.com/#frag).\n"
	html, err := Render(src)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(html, "javascript:") {
		t.Fatalf("expected javascript: URL to be stripped: %s", html)
	}
	if !strings.Contains(html, `data-target="Note A"`) {
		t.Fatalf("expected wikilink: %s", html)
	}
	if !strings.Contains(html, `data-tag="pkm"`) {
		t.Fatalf("expected tag: %s", html)
	}
	if strings.Contains(html, `<a href="https://example.com/#frag"><a`) || strings.Contains(html, `data-tag="frag"`) {
		t.Fatalf("unexpected nested tag link inside anchor: %s", html)
	}
}
