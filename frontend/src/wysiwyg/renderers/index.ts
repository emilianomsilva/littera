import type { Extension } from '@codemirror/state';
import type { WysiwygOptions } from '../config';
import { renderBlockWidgets, type BlockWidgetHandler } from './base';
import { renderPersistentMarks } from './persistentMarks';
import { codeBackground } from './codeBackground';
import { renderHeadings } from './headings';
import { renderEmphasis } from './emphasis';
import { renderLinks } from './links';
import { renderImages } from './images';
import { mathBlockWidgets } from './math';
import { mermaidBlockWidgets } from './mermaid';
import { renderTasks } from './tasks';
import { renderCitations } from './citations';
import { tablesBlockWidgets } from './tables';
import { iframesBlockWidgets } from './iframes';
import { renderBlockquotes } from './blockquotes';
import { renderPandoc } from './pandoc';
import { horizontalRulesBlockWidgets } from './horizontalRules';
import { renderAdmonitions } from './admonitions';
import { renderRawAdmonitions } from './rawAdmonitions';

/**
 * Builds the Markdown editor extension set for the given rendering options.
 * Mirrors Zettlr's `configureRenderers`: persistent marks and code background
 * layers are always active; inline widgets only in Preview mode.
 */
export function buildMarkdownRenderExtensions(options: WysiwygOptions): Extension[] {
  const isPreview = options.renderingMode === 'preview';
  const isRaw = options.renderingMode === 'raw';
  const ext: Extension[] = [...renderPersistentMarks, ...codeBackground];

  if (isPreview && options.renderHeadings) ext.push(renderHeadings);
  if (isPreview && options.renderEmphasis) ext.push(renderEmphasis);
  if (isPreview && options.renderLinks) ext.push(renderLinks);
  if (isPreview && options.renderImages) ext.push(renderImages);

  // One shared block-widget field scans the syntax tree once per transaction
  // instead of five independent StateFields each doing a full-document pass.
  const blockHandlers: BlockWidgetHandler[] = [];
  if (isPreview && options.renderMath) blockHandlers.push(mathBlockWidgets);
  if (isPreview) blockHandlers.push(mermaidBlockWidgets);
  if (isPreview && options.renderTables) blockHandlers.push(tablesBlockWidgets);
  if (isPreview && options.renderIframes) blockHandlers.push(iframesBlockWidgets);
  if (isPreview && options.renderHorizontalRules) blockHandlers.push(horizontalRulesBlockWidgets);
  if (blockHandlers.length > 0) ext.push(renderBlockWidgets(blockHandlers));

  if (isPreview && options.renderTasks) ext.push(renderTasks);
  if (isPreview && options.renderCitations) ext.push(renderCitations);
  if (isPreview && options.renderEmphasis) ext.push(...renderBlockquotes);
  if (isPreview && options.renderPandoc) ext.push(...renderPandoc);
  if (isPreview && options.renderAdmonitions) ext.push(...renderAdmonitions);
  if (isRaw || !options.renderAdmonitions) ext.push(...renderRawAdmonitions);

  return ext;
}
