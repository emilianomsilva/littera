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

func TestRenderFrontmatterCard(t *testing.T) {
	src := "---\n" +
		"title: \"Test Title\"\n" +
		"author:\n" +
		"  - Emiliano M. Silva\n" +
		"date: 2026-12-15\n" +
		"tags:\n" +
		"  - proof\n" +
		"  - markdown\n" +
		"keywords: [mermaid, katex]\n" +
		"---\n\n# Heading\n\nBody text.\n"
	html, err := Render(src)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		`class="md-frontmatter"`,
		`Test Title`,
		`Emiliano M. Silva`,
		`2026-12-15`,
		`data-tag="proof"`,
		`data-tag="markdown"`,
		`data-tag="mermaid"`,
		`<h1>Heading</h1>`,
	} {
		if !strings.Contains(html, want) {
			t.Fatalf("expected %q in frontmatter card HTML: %s", want, html)
		}
	}
	if strings.Contains(html, "<hr") {
		t.Fatalf("frontmatter delimiters must not leak as <hr>: %s", html)
	}
}

func TestRenderFrontmatterBOMAndCRLF(t *testing.T) {
	src := "\ufeff---\r\ntitle: Bom Title\r\n---\r\n\r\n# Hi\r\n"
	html, err := Render(src)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(html, `class="md-frontmatter"`) || !strings.Contains(html, "Bom Title") {
		t.Fatalf("expected BOM/CRLF frontmatter card: %s", html)
	}
	if !strings.Contains(html, "<h1>Hi</h1>") {
		t.Fatalf("expected body heading: %s", html)
	}
}

func TestRenderUnclosedFrontmatterNotConsumed(t *testing.T) {
	src := "---\ntitle: Not Closed\n\n# Hi\n"
	html, err := Render(src)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(html, "md-frontmatter") {
		t.Fatalf("unclosed frontmatter must not render a card: %s", html)
	}
}

func TestRenderFrontmatterEscapesHTML(t *testing.T) {
	src := "---\ntitle: \"<script>alert(1)</script>\"\n---\n\n# Hi\n"
	html, err := Render(src)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(html, "<script>") {
		t.Fatalf("frontmatter values must be escaped: %s", html)
	}
	if !strings.Contains(html, "&lt;script&gt;") {
		t.Fatalf("expected escaped title text: %s", html)
	}
}

func TestRenderThematicBreakNotFrontmatter(t *testing.T) {
	src := "---\njust a paragraph\n---\n\n# Hi\n"
	html, err := Render(src)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(html, "md-frontmatter") {
		t.Fatalf("thematic-break document must not render a card: %s", html)
	}
	if !strings.Contains(html, "just a paragraph") {
		t.Fatalf("paragraph must be preserved: %s", html)
	}
}
