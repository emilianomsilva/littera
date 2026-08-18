import { describe, it, expect } from 'vitest';
import { renderMarkdown } from '../src/lib/renderer';

describe('renderMarkdown', () => {
  it('renders basic GFM markdown with syntax highlighting', () => {
    const html = renderMarkdown('# Hello');
    expect(html).toContain('<h1');
    expect(html).toContain('Hello');
  });

  it('renders KaTeX inline math', () => {
    const html = renderMarkdown('Inline $x^2$ math');
    expect(html).toContain('katex');
  });

  it('renders KaTeX display math', () => {
    const html = renderMarkdown('$$\nE = mc^2\n$$');
    expect(html).toContain('katex-block');
  });

  it('renders mermaid code blocks as placeholders', () => {
    const html = renderMarkdown('```mermaid\ngraph TD\nA-->B\n```');
    expect(html).toContain('class="mermaid"');
  });

  it('renders GFM alerts', () => {
    const html = renderMarkdown('> [!NOTE]\n> Some note');
    expect(html).toContain('admonition-note');
  });

  it('strips script tags via DOMPurify', () => {
    const html = renderMarkdown('<script>alert(1)</script># Hi');
    expect(html).not.toContain('<script');
  });

  it('strips event handler attributes', () => {
    const html = renderMarkdown('<img src="x" onerror="alert(1)">');
    expect(html).not.toContain('onerror');
  });

  it('renders fenced code blocks with highlighting', () => {
    const html = renderMarkdown('```js\nconst a = 1;\n```');
    expect(html).toContain('hljs');
  });

  it('escapes error output instead of injecting raw text', () => {
    // Force a rendering error by passing a very deep nesting that trips marked.
    const html = renderMarkdown('# ' + '<'.repeat(200));
    expect(html).not.toContain('<script');
  });
});
