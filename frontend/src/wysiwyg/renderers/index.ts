import type { Extension } from '@codemirror/state';
import type { WysiwygOptions } from '../config';
import { renderPersistentMarks } from './persistentMarks';
import { codeBackground } from './codeBackground';
import { renderHeadings } from './headings';
import { renderEmphasis } from './emphasis';
import { renderLinks } from './links';
import { renderImages } from './images';
import { renderMath } from './math';
import { renderMermaid } from './mermaid';
import { renderTasks } from './tasks';
import { renderCitations } from './citations';
import { renderTables } from './tables';
import { renderIframes } from './iframes';
import { renderBlockquotes } from './blockquotes';
import { renderPandoc } from './pandoc';
import { renderHorizontalRules } from './horizontalRules';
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
  if (isPreview && options.renderMath) ext.push(...renderMath);
  if (isPreview) ext.push(...renderMermaid);
  if (isPreview && options.renderTasks) ext.push(renderTasks);
  if (isPreview && options.renderCitations) ext.push(renderCitations);
  if (isPreview && options.renderTables) ext.push(...renderTables);
  if (isPreview && options.renderIframes) ext.push(...renderIframes);
  if (isPreview && options.renderEmphasis) ext.push(...renderBlockquotes);
  if (isPreview && options.renderPandoc) ext.push(...renderPandoc);
  if (isPreview && options.renderHorizontalRules) ext.push(...renderHorizontalRules);
  if (isPreview && options.renderAdmonitions) ext.push(...renderAdmonitions);
  if (isRaw || !options.renderAdmonitions) ext.push(...renderRawAdmonitions);

  return ext;
}
