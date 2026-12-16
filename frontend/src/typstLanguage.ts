import { StreamLanguage, type StreamParser } from '@codemirror/language';

// Lightweight Typst tokenizer for CodeMirror (used for .typ files and `typst`
// fenced code blocks in Markdown). It covers Typst markup, comments, strings,
// raw blocks, math, labels/references, numbers/units, keywords and #commands.
// It is intentionally line-oriented and incremental so large documents stay fast.

interface TypstState {
  inBlockComment: boolean;
  inMath: boolean;
  rawFence: string;
}

const KEYWORDS = new Set([
  'let', 'set', 'show', 'context', 'if', 'else', 'for', 'while', 'in',
  'break', 'continue', 'return', 'import', 'include', 'as',
  'and', 'or', 'not',
]);

const CONSTANTS = new Set(['true', 'false', 'none', 'auto']);

function matchText(m: boolean | RegExpMatchArray | string): string {
  return typeof m === 'string' ? m : Array.isArray(m) ? m[0] : '';
}

export const typstStreamParser: StreamParser<TypstState> = {
  startState: () => ({ inBlockComment: false, inMath: false, rawFence: '' }),
  copyState: (state) => ({ ...state }),
  languageData: {
    commentTokens: { line: '//', block: { open: '/*', close: '*/' } },
    closeBrackets: { brackets: ['(', '[', '{', '$', '"'] },
  },
  token(stream, state) {
    // Inside a fenced raw block (```...```).
    if (state.rawFence) {
      if (stream.sol() && stream.match(state.rawFence)) {
        state.rawFence = '';
      }
      stream.skipToEnd();
      return 'string';
    }

    // Inside a block comment (/* ... */).
    if (state.inBlockComment) {
      while (!stream.eol()) {
        if (stream.match('*/')) {
          state.inBlockComment = false;
          break;
        }
        stream.next();
      }
      return 'blockComment';
    }

    // Inside multi-line math ($ ... $).
    if (state.inMath) {
      while (!stream.eol()) {
        if (stream.peek() === '$' && stream.string[stream.pos - 1] !== '\\') {
          stream.next();
          state.inMath = false;
          break;
        }
        stream.next();
      }
      return 'string.special';
    }

    // Line-start constructs: headings and opening raw fences.
    if (stream.sol()) {
      const heading = stream.match(/^=+[ \t]+.*/);
      if (heading) {
        const level = Math.min(3, matchText(heading).match(/^=+/)![0].length);
        return `heading${level}`;
      }
      const fence = stream.match(/^`{3,}/);
      if (fence) {
        state.rawFence = matchText(fence);
        stream.skipToEnd();
        return 'string';
      }
    }

    if (stream.eatSpace()) return null;

    // Comments.
    if (stream.match('//')) {
      stream.skipToEnd();
      return 'lineComment';
    }
    if (stream.match('/*')) {
      state.inBlockComment = true;
      return 'blockComment';
    }

    // Inline raw/code spans (`code`).
    if (stream.peek() === '`') {
      stream.next();
      while (!stream.eol()) {
        if (stream.next() === '`') break;
      }
      return 'string';
    }

    // Strings (single-line with escapes).
    if (stream.peek() === '"') {
      stream.next();
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === '\\') {
          stream.next();
          continue;
        }
        if (ch === '"') break;
      }
      return 'string';
    }

    // Math: consume a complete inline $...$ span, or enter multi-line math state.
    if (stream.peek() === '$' && stream.string[stream.pos - 1] !== '\\') {
      stream.next();
      while (!stream.eol()) {
        if (stream.peek() === '$' && stream.string[stream.pos - 1] !== '\\') {
          stream.next();
          return 'string.special';
        }
        stream.next();
      }
      state.inMath = true;
      return 'string.special';
    }

    // Labels <label> and references @ref.
    if (stream.peek() === '<' && stream.match(/^<[A-Za-z_][\w.:-]*>/)) {
      return 'labelName';
    }
    if (stream.peek() === '@' && stream.match(/^@[\w.:-]+/)) {
      return 'labelName';
    }

    // #commands / keywords / functions (including dotted module calls like #calc.pow).
    if (stream.peek() === '#') {
      stream.next();
      const cmd = stream.match(/^[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*/);
      if (cmd) {
        const word = matchText(cmd);
        if (KEYWORDS.has(word)) return 'keyword';
        if (CONSTANTS.has(word)) return 'bool';
        return 'variableName.function';
      }
      return 'operator';
    }

    // Numbers with optional units.
    if (stream.match(/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?:pt|mm|cm|in|em|fr|%|deg|rad|ms|s)?/)) {
      return 'number';
    }

    // Identifiers, keywords and constants.
    const ident = stream.match(/^[A-Za-z_][\w-]*/);
    if (ident) {
      const word = matchText(ident);
      if (KEYWORDS.has(word)) return 'keyword';
      if (CONSTANTS.has(word)) return 'bool';
      return 'variableName';
    }

    // Operators and escaped characters.
    if (stream.match(/^\\[\\#*_$@<>[\]`]/)) return 'escape';
    if (stream.match(/^[+\-*/=<>!&|?:^~]+/)) return 'operator';
    if (stream.match(/^[()[\]{},.;:]/)) return 'punctuation';

    stream.next();
    return null;
  },
};

export const typstLanguage = StreamLanguage.define(typstStreamParser);
