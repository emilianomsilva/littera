/**
 * Markdown parser configuration for the inline WYSIWYG editor.
 *
 * Uses the GFM Markdown base (tables, task lists, strikethrough, sub/sup,
 * emoji) plus Littera/Zettlr custom block and inline parsers.
 */

import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import type { LanguageSupport } from '@codemirror/language';
import { codeLanguageFor } from '../codeLanguages';
import { customTags } from './customTags';
import {
  admonitionComposite,
  admonitionParser,
  blockMathParser,
  citationParser,
  footnoteComposite,
  footnoteParser,
  footnoteRefParser,
  frontmatterParser,
  highlightParser,
  inlineMathParser,
  pandocAttributesParser,
  pandocDivComposite,
  pandocDivParser,
  pandocSpanParser,
  zknLinkParser,
  zknTagParser,
} from './parserExtensions';

export function createWysiwygMarkdownLanguage(): LanguageSupport {
  return markdown({
    base: markdownLanguage,
    codeLanguages: codeLanguageFor,
    extensions: {
      parseBlock: [
        pandocDivParser,
        // GitHub/Obsidian-style callouts (`> [!NOTE]`)
        admonitionParser,
        frontmatterParser,
        blockMathParser,
        footnoteRefParser,
      ],
      parseInline: [
        pandocSpanParser,
        inlineMathParser,
        footnoteParser,
        citationParser,
        zknLinkParser,
        zknTagParser,
        pandocAttributesParser,
        highlightParser,
      ],
      defineNodes: [
        // YAML frontmatter
        { name: 'YAMLFrontmatter', block: true },
        { name: 'YAMLFrontmatterStart', style: customTags.YAMLFrontmatterStart },
        { name: 'YAMLCodeContainer', block: true },
        { name: 'YAMLFrontmatterEnd', style: customTags.YAMLFrontmatterEnd },
        // Admonitions
        {
          name: 'Admonition',
          block: true,
          style: { 'Admonition/...': customTags.Admonition },
          composite: admonitionComposite,
        },
        { name: 'AdmonitionTitle', style: customTags.AdmonitionTitle },
        { name: 'AdmonitionKeyword', style: customTags.AdmonitionKeyword },
        { name: 'AdmonitionMark', style: customTags.AdmonitionMark },
        // Citations
        { name: 'Citation', style: { 'Citation/...': customTags.Citation } },
        { name: 'CitationMark', style: customTags.CitationMark },
        { name: 'CitationPrefix', style: customTags.CitationPrefix },
        { name: 'CitationSuppressAuthorFlag', style: customTags.CitationSuppressAuthorFlag },
        { name: 'CitationAtSign', style: customTags.CitationAtSign },
        { name: 'CitationCitekey', style: customTags.CitationCitekey },
        { name: 'CitationLocator', style: customTags.CitationLocator },
        { name: 'CitationSuffix', style: customTags.CitationSuffix },
        // Highlights
        { name: 'HighlightMark', style: customTags.HighlightMark },
        { name: 'HighlightContent', style: { 'HighlightContent/...': customTags.HighlightContent } },
        // Footnotes
        { name: 'Footnote', style: { 'Footnote/...': customTags.Footnote } },
        {
          name: 'FootnoteRef',
          style: { 'FootnoteRef/...': customTags.FootnoteRef },
          block: true,
          composite: footnoteComposite,
        },
        { name: 'FootnoteRefLabel', style: customTags.FootnoteRefLabel },
        // Wikilinks + tags
        { name: 'ZknLink', style: { 'ZknLink/...': customTags.ZknLink } },
        { name: 'ZknLinkMark', style: customTags.ZknLinkMark },
        { name: 'ZknLinkContent', style: customTags.ZknLinkContent },
        { name: 'ZknLinkTitle', style: customTags.ZknLinkTitle },
        { name: 'ZknLinkPipe', style: customTags.ZknLinkPipe },
        { name: 'ZknTag', style: { 'ZknTag/...': customTags.ZknTag } },
        { name: 'ZknTagMark', style: customTags.ZknTagMark },
        // Pandoc attributes / divs / spans
        { name: 'PandocAttribute', style: customTags.PandocAttribute },
        { name: 'PandocAttributeMark', style: customTags.PandocAttributeMark },
        {
          name: 'PandocDiv',
          block: true,
          style: { 'PandocDiv/...': customTags.PandocDiv },
          composite: pandocDivComposite,
        },
        { name: 'PandocDivInfo', style: customTags.PandocDivInfo },
        { name: 'PandocDivMark', style: customTags.PandocDivMark },
        { name: 'PandocSpan', style: { 'PandocSpan/...': customTags.PandocSpan } },
        { name: 'PandocSpanMark', style: customTags.PandocSpanMark },
      ],
    },
  });
}
