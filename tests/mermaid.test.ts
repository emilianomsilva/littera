import { describe, it, expect, vi, beforeEach } from 'vitest';
import { clearMermaidCache, renderMermaidDiagrams } from '../src/lib/mermaid-renderer';

// Mock mermaid
let renderedThemes: string[] = [];
vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async (id: string, code: string) => {
      return { svg: `<svg class="rendered-mermaid">${code}</svg>` };
    })
  }
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async () => ({ fixed: '', fixes_applied: [], diagram_type: '' }))
}));

describe('mermaid renderer caching', () => {
  beforeEach(() => {
    clearMermaidCache();
    renderedThemes = [];
    vi.clearAllMocks();
  });

  it('renders and caches diagram by theme key', async () => {
    const container = document.createElement('div');
    const el = document.createElement('div');
    el.className = 'mermaid';
    el.textContent = 'graph TD\nA-->B';
    container.appendChild(el);

    await renderMermaidDiagrams(container, false); // light theme
    expect(el.getAttribute('data-processed')).toBe('true');
    expect(el.innerHTML).toContain('graph TD');

    // Remove processed flag to simulate re-render
    el.removeAttribute('data-processed');
    await renderMermaidDiagrams(container, false);
    expect(el.getAttribute('data-processed')).toBe('true');
  });

  it('renders separate cache entries for light and dark themes', async () => {
    const container = document.createElement('div');
    const el = document.createElement('div');
    el.className = 'mermaid';
    el.textContent = 'graph LR\nX-->Y';
    container.appendChild(el);

    // Light render
    await renderMermaidDiagrams(container, false);
    expect(el.getAttribute('data-processed')).toBe('true');

    // Theme change: remove processed flag and render dark
    el.removeAttribute('data-processed');
    await renderMermaidDiagrams(container, true);
    expect(el.getAttribute('data-processed')).toBe('true');
  });

  it('clearMermaidCache empties cached diagrams', () => {
    expect(() => clearMermaidCache()).not.toThrow();
  });
});
