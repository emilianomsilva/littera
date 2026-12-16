import { defineConfig } from 'vite';
import solidPlugin from 'vite-plugin-solid';

// Deterministic vendor chunk split. Keeps acyclic dependency direction:
//   app -> vendor-icons / vendor-codemirror / vendor-wails -> vendor-lezer / vendor-solid
// @codemirror/* depends on @lezer/*, never the reverse, so the two chunks stay acyclic.
const VENDOR_CHUNKS: Array<[name: string, pattern: RegExp]> = [
  ['vendor-solid', /\/node_modules\/(?:solid-js|seroval|seroval-plugins)\//],
  ['vendor-icons', /\/node_modules\/lucide-solid\//],
  ['vendor-lezer', /\/node_modules\/@lezer\/(?:highlight|common|lr|markdown)\//],
  [
    'vendor-codemirror',
    /\/node_modules\/(?:@codemirror\/(?:autocomplete|commands|language|lint|search|state|view)\/|@marijn\/find-cluster-break\/|style-mod\/|w3c-keyname\/|crelt\/)/,
  ],
  ['vendor-wails', /\/node_modules\/@wailsio\/runtime\//],
];

// KaTeX/Mermaid and their dependency graphs are loaded via dynamic import from
// the Markdown preview enhancer. Leave them to Rollup's async chunking so they
// never get folded into the eagerly loaded `vendor` chunk.
const LAZY_LIB_DEPS = /\/node_modules\/(?:katex|mermaid|ts-dedent|stylis|roughjs|points-on-path|points-on-curve|path-data-parser|hachure-fill|marked|khroma|commander|es-toolkit|elkjs|dompurify|@types\/trusted-types|dayjs|dagre-d3-es|lodash-es|d3(?:-[a-z-]+)?|rw|iconv-lite|safer-buffer|delaunator|robust-predicates|cytoscape(?:-cose-bilkent|-fcose)?|cose-base|layout-base|chevrotain|@chevrotain\/[^/]+|@upsetjs\/venn\.js|@iconify\/[^/]+|import-meta-resolve|@antfu\/install-pkg|tinyexec|package-manager-detector|@braintree\/sanitize-url|@mermaid-js\/[^/]+)\//;

function manualChunks(id: string): string | undefined {
  const normalized = id.replace(/\\/g, '/');
  for (const [name, pattern] of VENDOR_CHUNKS) {
    if (pattern.test(normalized)) return name;
  }
  // Language packs (including legacy modes) are loaded lazily by fenced code
  // blocks; let Vite create async chunks instead of folding them into an
  // eagerly loaded vendor bundle.
  if (/\/node_modules\/(?:@codemirror\/lang-|@codemirror\/legacy-modes\/|@lezer\/)/.test(normalized)) {
    return undefined;
  }
  if (LAZY_LIB_DEPS.test(normalized)) return undefined;
  if (normalized.includes('/node_modules/')) return 'vendor';
  return undefined;
}

export default defineConfig({
  base: './',
  plugins: [solidPlugin()],
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks,
      },
    },
  },
});
