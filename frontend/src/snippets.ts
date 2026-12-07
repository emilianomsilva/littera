export interface Snippet {
  prefix: string;
  body: string;
  description: string;
}

export interface SnippetStop {
  from: number;
  to: number;
}

export interface ExpandedSnippet {
  text: string;
  stops: SnippetStop[];
}

export const BUILTIN_SNIPPETS: Snippet[] = [
  {
    prefix: 'fm',
    description: 'YAML frontmatter template',
    body: '---\ntitle: $1\ntags: [$2]\ndate: $CURRENT_DATE\n---\n\n$0',
  },
  {
    prefix: 'fig',
    description: 'Typst figure skeleton',
    body: '#figure(\n  image("$1"),\n  caption: [$2],\n)$0',
  },
  {
    prefix: 'callout',
    description: 'Admonition callout block',
    body: '> [!${1:NOTE}] $2\n>\n> $0',
  },
  {
    prefix: 'fn',
    description: 'Footnote reference + definition',
    body: '[^$1]\n\n[^$1]: $0',
  },
  {
    prefix: 'tbl',
    description: 'Markdown table 3x3',
    body: '| $1 | $2 | $3 |\n| --- | --- | --- |\n| $4 | $5 | $6 |\n| $7 | $8 | $0 |',
  },
  {
    prefix: 'task',
    description: 'Task list item',
    body: '- [ ] $0',
  },
  {
    prefix: 'link',
    description: 'Markdown link',
    body: '[$1](https://$0)',
  },
  {
    prefix: 'cite',
    description: 'Citation',
    body: '[@$0]',
  },
  {
    prefix: 'math',
    description: 'Typst math block',
    body: '$ $0 $',
  },
  {
    prefix: 'details',
    description: 'Collapsible details block',
    body: '<details>\n<summary>$1</summary>\n\n$0\n</details>',
  },
];

const KEY = 'littera.snippets.v1';

export function loadCustomSnippets(): Snippet[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s) => s && typeof s.prefix === 'string' && typeof s.body === 'string')
      .map((s) => ({
        prefix: s.prefix.trim(),
        body: s.body as string,
        description: typeof s.description === 'string' ? s.description : 'Custom snippet',
      }))
      .filter((s) => s.prefix !== '');
  } catch {
    return [];
  }
}

export function saveCustomSnippets(snippets: Snippet[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(snippets));
  } catch {
    /* storage unavailable: session-only */
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Expand snippet variables + tab stops. Returns insertable text and stop ranges (relative offsets). */
export function expandSnippet(body: string, vars: { filename: string }): ExpandedSnippet {
  const now = new Date();
  const values: Record<string, string> = {
    CURRENT_DATE: `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`,
    CURRENT_TIME: `${pad2(now.getHours())}:${pad2(now.getMinutes())}`,
    CURRENT_YEAR: String(now.getFullYear()),
    CURRENT_MONTH: pad2(now.getMonth() + 1),
    CURRENT_DAY: pad2(now.getDate()),
    FILENAME: vars.filename,
    UUID: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `id-${Date.now()}`,
    ZETTEL_ID: `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}${pad2(now.getHours())}${pad2(now.getMinutes())}`,
  };
  let text = body.replace(/\$([A-Z_]+)/g, (m, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? values[name] : m,
  );
  const stops: { n: number; from: number; to: number }[] = [];
  let out = '';
  let i = 0;
  const numbered: Record<number, { from: number; to: number }[]> = {};
  while (i < text.length) {
    if (text[i] === '$' && i + 1 < text.length) {
      const rest = text.slice(i + 1);
      let m = rest.match(/^\{(\d+):([^}]*)\}/);
      if (m) {
        const n = Number(m[1]);
        const start = out.length;
        out += m[2];
        (numbered[n] = numbered[n] || []).push({ from: start, to: out.length });
        i += 1 + m[0].length;
        continue;
      }
      m = rest.match(/^(\d+)/);
      if (m) {
        const n = Number(m[1]);
        (numbered[n] = numbered[n] || []).push({ from: out.length, to: out.length });
        i += 1 + m[0].length;
        continue;
      }
    }
    out += text[i];
    i++;
  }
  const order = Object.keys(numbered)
    .map(Number)
    .sort((a, b) => a - b);
  for (const n of order) {
    if (n === 0) continue;
    for (const s of numbered[n]) stops.push({ n, ...s });
  }
  if (numbered[0]) {
    for (const s of numbered[0]) stops.push({ n: 0, ...s });
  } else if (stops.length === 0) {
    stops.push({ n: 0, from: out.length, to: out.length });
  } else {
    const last = stops[stops.length - 1];
    stops.push({ n: 0, from: last.to, to: last.to });
  }
  return { text: out, stops };
}
