/**
 * Custom Lezer highlight tags for the Markdown WYSIWYG parser.
 *
 * Ported from Zettlr's `markdown-editor/util/custom-tags.ts` (GNU GPL v3,
 * compatible with Littera's AGPL-3.0-or-later license).
 */

import { Tag, tags } from '@lezer/highlight';

// NOTE: Changes here must be reflected in syntax.ts and parser.ts
export const customTags = {
  YAMLFrontmatter: Tag.define(tags.monospace),
  YAMLFrontmatterStart: Tag.define(tags.contentSeparator),
  YAMLCodeContainer: Tag.define(),
  YAMLFrontmatterEnd: Tag.define(tags.contentSeparator),
  // Admonitions
  Admonition: Tag.define(),
  AdmonitionKeyword: Tag.define(tags.keyword),
  AdmonitionMark: Tag.define(tags.meta),
  AdmonitionTitle: Tag.define(tags.attributeValue),
  // Citations
  Citation: Tag.define(),
  CitationMark: Tag.define(tags.processingInstruction),
  CitationPrefix: Tag.define(),
  CitationSuppressAuthorFlag: Tag.define(tags.processingInstruction),
  CitationAtSign: Tag.define(tags.processingInstruction),
  CitationCitekey: Tag.define(),
  CitationLocator: Tag.define(),
  CitationSuffix: Tag.define(),
  // Footnotes: `[^1] ... [^1]: note`
  Footnote: Tag.define(),
  FootnoteRef: Tag.define(),
  FootnoteRefLabel: Tag.define(),
  // Zettelkasten links: [[link|title]]
  ZknLink: Tag.define(),
  ZknLinkMark: Tag.define(),
  ZknLinkContent: Tag.define(),
  ZknLinkTitle: Tag.define(),
  ZknLinkPipe: Tag.define(tags.processingInstruction),
  // Zettelkasten tags: #my-tag
  ZknTag: Tag.define(),
  ZknTagMark: Tag.define(),
  // Pandoc attributes: `# Heading {.unnumbered}`
  PandocAttribute: Tag.define(),
  PandocAttributeMark: Tag.define(),
  // Pandoc divs: `::: class {#id}`
  PandocDiv: Tag.define(),
  PandocDivInfo: Tag.define(),
  PandocDivMark: Tag.define(),
  // Pandoc spans: `[content]{.mark}`
  PandocSpan: Tag.define(),
  PandocSpanMark: Tag.define(),
  // Highlight marks: `==content==`
  HighlightMark: Tag.define(),
  HighlightContent: Tag.define(),
};

export type CustomTagName = keyof typeof customTags;
