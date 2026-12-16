/**
 * Custom Lezer Markdown parser extensions used by the inline WYSIWYG editor.
 *
 * These port Zettlr's Markdown parser extensions (GNU GPL v3, compatible with
 * Littera's AGPL-3.0-or-later license): frontmatter, math, highlights,
 * wikilinks, tags, footnotes, admonitions and Pandoc attributes/spans/divs.
 * The citation parser is a lighter scan that recognises bracketed and inline
 * citation clusters without the full locator grammar.
 */

import type { DelimiterType, InlineParser, BlockParser, BlockContext, Line, Element as MDElement } from '@lezer/markdown';
import { StreamLanguage } from '@codemirror/language';
import { stexMath } from '@codemirror/legacy-modes/mode/stex';
import { isAttributeContent } from './pandocAttributes';

const stexLang = StreamLanguage.define(stexMath);

// ── YAML frontmatter ────────────────────────────────────────────────────────

const frontmatterEndRe = /^(?:-{3}|\.{3})$/;

export const frontmatterParser: BlockParser = {
  name: 'frontmatter',
  before: 'HorizontalRule',
  parse(ctx, line) {
    if (line.text !== '---' || ctx.lineStart !== 0) return false;
    const yamlLines: string[] = [];
    while (ctx.nextLine() && !frontmatterEndRe.test(line.text)) {
      yamlLines.push(line.text);
    }
    if (!frontmatterEndRe.test(line.text)) return false;
    if (yamlLines.length > 0 && yamlLines[0].trim() === '') return false;

    const wrapper = ctx.elt('YAMLFrontmatter', 0, ctx.lineStart + 3, [
      ctx.elt('YAMLFrontmatterStart', 0, 3),
      ctx.elt('CodeText', 4, ctx.lineStart - 1, [ctx.elt('YAMLCodeContainer', 4, ctx.lineStart - 1)]),
      ctx.elt('YAMLFrontmatterEnd', ctx.lineStart, ctx.lineStart + 3),
    ]);
    ctx.nextLine();
    ctx.addElement(wrapper);
    return true;
  },
};

// ── Math ────────────────────────────────────────────────────────────────────

const MathDelimiter: DelimiterType = {};
const blockMathRE = /^(\s*\$\$)\s*$/;
const blankLineRe = /^\s*$/;

export const inlineMathParser: InlineParser = {
  name: 'inlineMath',
  parse(ctx, next, pos) {
    if (next !== 36) return -1; // '$'
    const isInlineDisplayMath = ctx.char(pos + 1) === 36;
    const delimLength = isInlineDisplayMath ? 2 : 1;

    const opening = ctx.findOpeningDelimiter(MathDelimiter);
    if (opening === null) {
      const invalidOpening = !isInlineDisplayMath && /\s/.test(ctx.slice(pos + 1, pos + 2));
      return invalidOpening ? -1 : ctx.addDelimiter(MathDelimiter, pos, pos + delimLength, true, false);
    }

    const delim = ctx.getDelimiterAt(opening);
    if (delim === null) return -1;
    if (delim.to - delim.from !== delimLength) return -1;

    if (
      !isInlineDisplayMath &&
      (/\s/.test(ctx.slice(pos - 1, pos)) || /\d/.test(ctx.slice(pos + 1, pos + 2)))
    ) {
      const invalidOpening = /\s/.test(ctx.slice(pos + 1, pos + 2));
      return invalidOpening ? -1 : ctx.addDelimiter(MathDelimiter, pos, pos + delimLength, true, false);
    }

    ctx.takeContent(opening);
    ctx.addDelimiter(MathDelimiter, pos, pos + delimLength, false, true);

    const contents = ctx.slice(delim.to, pos);
    let innerElements: MDElement;
    try {
      innerElements = ctx.elt(stexLang.parser.parse(contents), delim.to);
    } catch {
      innerElements = ctx.elt('CodeText', delim.to, pos);
    }
    const openingMark = ctx.elt('CodeMark', delim.from, delim.to);
    const closingMark = ctx.elt('CodeMark', pos, pos + delimLength);
    return ctx.addElement(
      ctx.elt('InlineCode', delim.from, pos + delimLength, [openingMark, innerElements, closingMark]),
    );
  },
};

export const blockMathParser: BlockParser = {
  name: 'blockMath',
  parse(ctx, line) {
    if (!blockMathRE.test(line.text)) return false;
    const equationLines: string[] = [];
    const blockStart = ctx.lineStart;
    const from = ctx.lineStart + line.text.length + 1;
    while (ctx.nextLine()) {
      if (blankLineRe.test(line.text) || blockMathRE.test(line.text)) break;
      equationLines.push(line.text);
    }
    if (!blockMathRE.test(line.text)) return false;

    let innerElements: MDElement;
    try {
      innerElements = ctx.elt(stexLang.parser.parse(equationLines.join('\n')), from);
    } catch {
      innerElements = ctx.elt('CodeText', from, ctx.prevLineEnd());
    }
    const codeText = ctx.elt('CodeText', from, ctx.prevLineEnd(), [innerElements]);
    const openingMark = ctx.elt('CodeMark', blockStart, from - 1);
    const closingMark = ctx.elt('CodeMark', ctx.lineStart, ctx.lineStart + line.text.length);

    ctx.addElement(
      ctx.elt('FencedCode', blockStart, ctx.lineStart + line.text.length, [openingMark, codeText, closingMark]),
    );
    ctx.nextLine();
    return true;
  },
};

// ── Highlight (`==text==` / `::text::`) ─────────────────────────────────────

const HighlightDelimiter: DelimiterType = {
  resolve: 'HighlightContent',
  mark: 'HighlightMark',
};

function allowedSurroundingChar(c: number): boolean {
  const char = String.fromCharCode(c);
  return /\p{Z}|\p{S}|\p{P}/u.test(char);
}

export const highlightParser: InlineParser = {
  name: 'highlights',
  parse(ctx, next, pos) {
    if (next !== 58 /* : */ && next !== 61 /* = */) return -1;
    if (pos === ctx.end || next !== ctx.char(pos + 1)) return -1;

    const bol = pos === ctx.offset;
    const eol = pos + 2 === ctx.end;
    const validBefore = bol || (pos > ctx.offset && allowedSurroundingChar(ctx.char(pos - 1)));
    const validAfter = eol || (pos + 1 < ctx.end && allowedSurroundingChar(ctx.char(pos + 2)));

    const isOpening = validBefore && !validAfter;
    const isClosing = validAfter;
    if (!isOpening && !isClosing) return -1;
    return ctx.addDelimiter(HighlightDelimiter, pos, pos + 2, isOpening, isClosing);
  },
};

// ── Wikilinks (`[[target|title]]`) ──────────────────────────────────────────

const ZknLinkDelimiter: DelimiterType = {};

export const zknLinkParser: InlineParser = {
  name: 'zkn-links',
  before: 'Link',
  parse(ctx, next, pos) {
    if (next === 91 && ctx.char(pos + 1) === 91) {
      ctx.addDelimiter(ZknLinkDelimiter, pos, pos + 2, true, false);
      return -1;
    }
    let opening: number | null = null;
    if (next === 93 && ctx.char(pos + 1) === 93) {
      opening = ctx.findOpeningDelimiter(ZknLinkDelimiter);
    }
    if (opening === null) return -1;
    const delim = ctx.getDelimiterAt(opening);
    if (delim === null) return -1;

    ctx.takeContent(opening);
    ctx.addDelimiter(ZknLinkDelimiter, pos, pos + 2, false, true);

    const contents = ctx.slice(delim.to, pos);
    const pipeIdx = contents.indexOf('|');
    const children: MDElement[] = [];
    if (pipeIdx > 0 && pipeIdx < contents.length - 1) {
      children.push(
        ctx.elt('ZknLinkContent', delim.to, delim.to + pipeIdx),
        ctx.elt('ZknLinkPipe', delim.to + pipeIdx, delim.to + pipeIdx + 1),
        ctx.elt('ZknLinkTitle', delim.to + pipeIdx + 1, pos),
      );
    } else {
      children.push(ctx.elt('ZknLinkContent', delim.to, pos));
    }
    const openingMark = ctx.elt('ZknLinkMark', delim.from, delim.to);
    const closingMark = ctx.elt('ZknLinkMark', pos, pos + 2);
    return ctx.addElement(ctx.elt('ZknLink', delim.from, pos + 2, [openingMark, ...children, closingMark]));
  },
};

// ── Tags (`#tag`) ───────────────────────────────────────────────────────────

const allowedTagBefore = /^[ \t\n\(\{\[]$/;
const tagRE = /^##?[\p{L}\p{N}\p{Emoji}\uFE0F_/-]+#?/u;

export const zknTagParser: InlineParser = {
  name: 'zkn-tags',
  parse(ctx, next, pos) {
    if (next !== 35) return -1;
    if (pos > ctx.offset && !allowedTagBefore.test(ctx.slice(pos - 1, pos))) return -1;
    const match = tagRE.exec(ctx.text.slice(pos - ctx.offset));
    if (match === null) return -1;
    // Do not mistake heading markers at line start for tags.
    const atLineStart = pos === ctx.offset || ctx.slice(ctx.offset, pos).trim() === '';
    if (atLineStart) return -1;
    const tagMark = ctx.elt('ZknTagMark', pos, pos + 1);
    return ctx.addElement(ctx.elt('ZknTag', pos, pos + match[0].length, [tagMark]));
  },
};

// ── Footnotes ───────────────────────────────────────────────────────────────

const FootnoteDelimiter: DelimiterType = {};
const validFootnoteRe = /^[^\s^[\]]+$/;
const footnoteRefRe = /^\[\^[^\s^[\]]+\]:\s/;

export const footnoteParser: InlineParser = {
  name: 'footnotes',
  before: 'Link',
  parse(ctx, next, pos) {
    if (next !== 91 && next !== 94 && next !== 93) return -1;
    if (next === 91 && ctx.char(pos + 1) === 94) {
      ctx.addDelimiter(FootnoteDelimiter, pos, pos + 2, true, false);
      return -1;
    }
    if (next === 94 && ctx.char(pos + 1) === 91) {
      return ctx.addDelimiter(FootnoteDelimiter, pos, pos + 2, true, false);
    }
    let opening: number | null = null;
    if (next === 93) opening = ctx.findOpeningDelimiter(FootnoteDelimiter);
    if (opening === null) return -1;
    const delim = ctx.getDelimiterAt(opening);
    if (delim === null) return -1;
    const isInline = ctx.char(delim.from) === 94;
    if (!isInline && !validFootnoteRe.test(ctx.slice(delim.to, pos))) return -1;
    const children = ctx.takeContent(opening);
    ctx.addDelimiter(FootnoteDelimiter, pos, pos + 1, false, true);
    return ctx.addElement(ctx.elt('Footnote', delim.from, pos + 1, isInline ? children : undefined));
  },
};

export const footnoteRefParser: BlockParser = {
  name: 'footnote-refs',
  parse(ctx, line) {
    if (ctx.depth > 1) return false;
    const match = footnoteRefRe.exec(line.text);
    if (!match) return false;
    ctx.startComposite('FootnoteRef', 0);
    ctx.addElement(ctx.elt('FootnoteRefLabel', ctx.lineStart, ctx.lineStart + match[0].length - 1));
    line.moveBaseColumn(match[0].length);
    return null;
  },
  endLeaf(ctx, line) {
    if (ctx.parentType().name === 'FootnoteRef') return footnoteRefRe.test(line.text);
    return false;
  },
};

export function footnoteComposite(ctx: BlockContext, line: Line): boolean {
  if (line.indent >= 4 || (/^\s*$/.test(line.text) && /^([ ]{4,}|\t)/.test(ctx.peekLine()))) {
    line.moveBaseColumn(4);
    return true;
  }
  return false;
}

// ── Citations (`[@key]`, `@key`) ────────────────────────────────────────────

const CITEKEY_CHAR_RE = /[\w:.#$%&\-+?<>~/]/;

function validCitationBefore(ctx: { char(pos: number): number }, pos: number): boolean {
  const prev = ctx.char(pos - 1);
  return Number.isNaN(prev) || [9, 10, 13, 32, 40, 91, 123].includes(prev);
}

export const citationParser: InlineParser = {
  name: 'citations',
  before: 'Link',
  parse(ctx, next, pos) {
    if (next !== 64 && next !== 91) return -1;
    if (!validCitationBefore(ctx, pos)) return -1;

    if (next === 91) {
      const close = ctx.text.indexOf(']', pos - ctx.offset + 1);
      if (close < 0) return -1;
      const absClose = ctx.offset + close;
      const content = ctx.slice(pos + 1, absClose);
      if (!content.includes('@')) return -1;
      if (!/@[\w:.#$%&\-+?<>~/]+/.test(content)) return -1;
      if (content.includes('\n')) return -1;
      // Do not steal `[label](url)` links whose label happens to contain an @.
      if (ctx.char(absClose + 1) === 40) return -1;
      return ctx.addElement(ctx.elt('Citation', pos, absClose + 1));
    }

    // Inline citation `@key` or `@key [p. 4]`.
    let i = pos + 1;
    if (ctx.char(i) === 123) {
      const closeBrace = ctx.text.indexOf('}', i - ctx.offset + 1);
      if (closeBrace < 0) return -1;
      i = ctx.offset + closeBrace + 1;
    } else {
      while (i < ctx.end && CITEKEY_CHAR_RE.test(String.fromCharCode(ctx.char(i)))) i++;
      if (i === pos + 1) return -1;
      const last = String.fromCharCode(ctx.char(i - 1));
      if (/[^a-zA-Z0-9]/.test(last) && i - 1 > pos + 1) i--;
    }
    if (ctx.char(i) === 32 && ctx.char(i + 1) === 91) {
      const close = ctx.text.indexOf(']', i - ctx.offset + 1);
      if (close >= 0) {
        const absClose = ctx.offset + close;
        if (!ctx.slice(i + 1, absClose).includes('\n')) i = absClose + 1;
      }
    }
    return ctx.addElement(ctx.elt('Citation', pos, i));
  },
};

// ── Admonitions (`> [!NOTE]`, ...) ──────────────────────────────────────────

const admonitionRE = /^>(?<ws>\s*)\[!(?<keyword>note|tip|important|warning|caution|)\](?:\s*|(?<title>(.+)))$/id;
const admonitionStartRE = /^(>\s*)+/;

export const validAdmonitionKeywords: string[] = ['note', 'tip', 'important', 'warning', 'caution'];

function admonitionNestingLevel(text: string): number {
  let depth = 0;
  for (let idx = 0; idx < text.length; idx++) {
    if (text.charAt(idx) === '>') depth++;
    else if (!/\s/.test(text.charAt(idx))) break;
  }
  return depth;
}

export const admonitionParser: BlockParser = {
  name: 'admonition',
  before: 'Blockquote',
  parse(ctx, line) {
    if (!admonitionStartRE.test(line.text)) return false;
    const linetext = line.text.slice(line.pos);
    const match = admonitionRE.exec(linetext);
    const groups = match?.groups;
    const indexGroups = match?.indices?.groups;
    if (!groups || !indexGroups) return false;
    if (groups.keyword === undefined) return false;
    if (!validAdmonitionKeywords.includes(groups.keyword.toLowerCase())) return false;

    ctx.startComposite('Admonition', line.pos, admonitionNestingLevel(line.text));
    const linestart = ctx.lineStart + line.pos;
    ctx.addElement(ctx.elt('QuoteMark', linestart, linestart + 1));

    const skippedSpace = ctx.lineStart + line.skipSpace(line.pos + 1);
    const kwRange = indexGroups.keyword;
    const kwStart = kwRange[0];
    const kwEnd = kwRange[1];
    ctx.addElement(ctx.elt('AdmonitionMark', skippedSpace, skippedSpace + 2));
    ctx.addElement(ctx.elt('AdmonitionKeyword', linestart + kwStart, linestart + kwEnd));
    ctx.addElement(ctx.elt('AdmonitionMark', linestart + kwEnd, linestart + kwEnd + 1));

    let lineBasePos = line.pos + kwEnd + 1;
    if (groups.title !== undefined && indexGroups.title !== undefined) {
      const titleRange = indexGroups.title;
      const titleFrom = titleRange[0];
      const titleTo = titleRange[1];
      const skipped = line.skipSpace(titleFrom);
      ctx.addElement(ctx.elt('AdmonitionTitle', linestart + skipped, linestart + titleTo));
      lineBasePos = line.pos + titleTo;
    }
    line.moveBase(line.skipSpace(lineBasePos));
    return null;
  },
};

export function admonitionComposite(ctx: BlockContext, line: Line, value: number): boolean {
  if (!admonitionStartRE.test(line.text)) return false;
  if (admonitionNestingLevel(line.text) < value) return false;
  line.addMarker(ctx.elt('QuoteMark', ctx.lineStart + line.pos, ctx.lineStart + line.pos + 1));
  line.moveBase(line.skipSpace(line.pos + 1));
  return true;
}

// ── Pandoc attributes / spans / divs ────────────────────────────────────────

const PandocAttributeDelimiter: DelimiterType = {};

export const pandocAttributesParser: InlineParser = {
  name: 'pandoc-attributes',
  parse(ctx, next, pos) {
    if (next === 123) {
      return ctx.addDelimiter(PandocAttributeDelimiter, pos, pos + 1, true, false);
    }
    let opening: number | null = null;
    if (next === 125) opening = ctx.findOpeningDelimiter(PandocAttributeDelimiter);
    if (opening === null) return -1;
    const delim = ctx.getDelimiterAt(opening);
    if (delim === null) return -1;

    const whitespaceBefore = /^\s*$/.test(ctx.slice(delim.from - 1, delim.from));
    const whitespaceAfter = /^\s*$/.test(ctx.text.slice(pos - ctx.offset + 1));
    if (whitespaceBefore && !whitespaceAfter) return -1;
    if (!isAttributeContent(ctx.slice(delim.to, pos))) return -1;

    ctx.takeContent(opening);
    ctx.addDelimiter(PandocAttributeDelimiter, pos, pos + 1, false, true);
    const openingMark = ctx.elt('PandocAttributeMark', delim.from, delim.to);
    const closingMark = ctx.elt('PandocAttributeMark', pos, pos + 1);
    return ctx.addElement(ctx.elt('PandocAttribute', delim.from, pos + 1, [openingMark, closingMark]));
  },
};

const PandocSpanDelimiter: DelimiterType = {};
const pandocSpanClosingRe = /^\](?<attr>\{[^\}]*\})/d;

export const pandocSpanParser: InlineParser = {
  name: 'pandoc-span',
  before: 'Link',
  parse(ctx, next, pos) {
    if (next === 91) {
      ctx.addDelimiter(PandocSpanDelimiter, pos, pos + 1, true, false);
      return -1;
    }
    if (next !== 93) return -1;
    const match = pandocSpanClosingRe.exec(ctx.text.slice(pos - ctx.offset));
    if (!match?.indices?.groups) return -1;
    const opening = ctx.findOpeningDelimiter(PandocSpanDelimiter);
    if (opening === null) return -1;
    const delim = ctx.getDelimiterAt(opening);
    if (delim === null) return -1;

    const attrGroup = match.indices.groups.attr;
    const attrFrom = pos - ctx.offset + attrGroup[0];
    const attrTo = pos - ctx.offset + attrGroup[1];
    const attr = ctx.parser.parseInline(ctx.text.slice(attrFrom, attrTo), ctx.offset + attrFrom);
    const nodeId = ctx.parser.nodeSet.types.find((node) => node.is('PandocAttribute'))?.id;
    if (attr.length !== 1 || attr[0].type !== nodeId) return -1;

    const innerElements = ctx.takeContent(opening);
    ctx.addDelimiter(PandocSpanDelimiter, pos, pos + 1, false, true);
    const openingMark = ctx.elt('PandocSpanMark', delim.from, delim.to);
    const closingMark = ctx.elt('PandocSpanMark', pos, pos + 1);
    return ctx.addElement(
      ctx.elt('PandocSpan', delim.from, ctx.offset + attrTo, [
        openingMark,
        ...innerElements,
        closingMark,
        ...attr,
      ]),
    );
  },
};

const pandocDivOpeningRe = /^(?<mark>:{3,})[ \t]*(?:(?<name>[\w\-.]+)|(?:(?<class>[\w\-.]+)[ \t]+)?(?<attr>\{[^\}]*\}))\s*$/d;
const pandocDivClosingRe = /^(?<mark>:{3,})\s*$/d;

function pandocDivNestingLevel(ctx: BlockContext): number {
  let depth = 1;
  for (let n = ctx.depth - 1; n >= 0; n--) {
    if (ctx.parentType(n).is('PandocDiv')) depth++;
  }
  return depth;
}

export const pandocDivParser: BlockParser = {
  name: 'pandoc-div',
  parse(ctx, line) {
    if (line.pos > 0) return false;
    const match = pandocDivOpeningRe.exec(line.text);
    if (!match?.indices?.groups) return false;
    if ((match.groups?.name ?? match.groups?.class ?? match.groups?.attr) === undefined) return false;

    ctx.startComposite('PandocDiv', 0, pandocDivNestingLevel(ctx) + 1);
    let lineBasePos = 0;
    const markRange = match.indices.groups.mark;
    ctx.addElement(ctx.elt('PandocDivMark', ctx.lineStart + markRange[0], ctx.lineStart + markRange[1]));
    lineBasePos = markRange[1];

    if (match.groups?.name !== undefined || match.groups?.class !== undefined) {
      const classRange = match.indices.groups.name ?? match.indices.groups.class;
      ctx.addElement(ctx.elt('PandocDivInfo', ctx.lineStart + classRange[0], ctx.lineStart + classRange[1]));
      lineBasePos = classRange[1];
    }
    if (match.groups?.attr !== undefined) {
      const attrRange = match.indices.groups.attr;
      const attr = ctx.parser.parseInline(line.text.slice(attrRange[0], attrRange[1]), ctx.lineStart + attrRange[0]);
      if (attr.length === 1) {
        const nodeId = ctx.parser.nodeSet.types.find((node) => node.is('PandocAttribute'))?.id;
        if (attr[0].type === nodeId) {
          ctx.addElement(attr[0]);
          lineBasePos = attrRange[1];
        }
      }
    }
    line.moveBase(lineBasePos);
    return null;
  },
  endLeaf(ctx, line) {
    if (ctx.parentType().name === 'PandocDiv') {
      return pandocDivClosingRe.test(line.text) || pandocDivOpeningRe.test(line.text);
    }
    return pandocDivClosingRe.test(line.text);
  },
};

export function pandocDivComposite(ctx: BlockContext, line: Line, value: number): boolean {
  if (value !== pandocDivNestingLevel(ctx)) return true;
  const match = pandocDivClosingRe.exec(line.text);
  if (!match?.indices?.groups) return true;
  const markRange = match.indices.groups.mark;
  const from = ctx.lineStart + markRange[0];
  const to = ctx.lineStart + markRange[1];
  line.addMarker(ctx.elt('PandocDivMark', from, to));
  line.moveBase(to);
  return false;
}
