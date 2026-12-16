/**
 * Pandoc attribute list parser (`{#id .class key=value}`).
 *
 * Ported from Zettlr's `common/pandoc-util/parse-pandoc-attributes.ts`
 * (GNU GPL v3, compatible with Littera's AGPL-3.0-or-later license).
 */

export interface ParsedPandocAttributes {
  id?: string;
  classes?: string[];
  properties?: Record<string, string>;
}

export function formatPandocAttributes(attributes: ParsedPandocAttributes): string {
  const parts: string[] = [];
  if (attributes.id !== undefined) parts.push('#' + attributes.id);
  if (attributes.classes !== undefined) parts.push(attributes.classes.map((v) => '.' + v).join(' '));
  if (attributes.properties !== undefined) {
    const properties = Object.entries(attributes.properties)
      .map(([key, value]) => {
        if (value !== undefined) {
          return value.includes('"') ? `${key}='${value}'` : `${key}="${value}"`;
        }
        return key;
      })
      .join(' ');
    parts.push(properties);
  }
  return parts.join(' ');
}

const pandocAttributeRe =
  /#(?<id>[\w\-:.]+)|\.(?<class>[\w\-:.]+)|(?<attr>(?<key>[\w\-_]+)=(?:"(?<quoted>[^"]*)"|'(?<singleQuoted>[^']*)'|(?<unquoted>[^\s"]+)))|(?<unnumbered>(?<![\w-])-+(?![\w-]))/g;

const attributeTokenRE = new RegExp(pandocAttributeRe.source, 'y');

export function isAttributeContent(content: string): boolean {
  let pos = content.length - content.trimStart().length;
  while (pos < content.length) {
    attributeTokenRE.lastIndex = pos;
    const match = attributeTokenRE.exec(content);
    if (match === null || match[0] === '') return false;
    pos = attributeTokenRE.lastIndex;
    while (pos < content.length && /\s/.test(content[pos])) pos++;
  }
  return true;
}

export function parsePandocAttributes(attrString: string): ParsedPandocAttributes {
  let text = attrString.trim();
  if (text.startsWith('{')) text = text.slice(1);
  if (text.endsWith('}')) text = text.slice(0, -1);

  const parsed: ParsedPandocAttributes = {};
  pandocAttributeRe.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pandocAttributeRe.exec(text)) !== null) {
    if (!match.groups) break;
    if (match.groups.id) parsed.id = match.groups.id;
    if (match.groups.class) {
      if (parsed.classes === undefined) parsed.classes = [];
      parsed.classes.push(match.groups.class);
    }
    if (match.groups.unnumbered) {
      if (parsed.classes === undefined) parsed.classes = [];
      parsed.classes.push('unnumbered');
    }
    if (match.groups.attr) {
      const key = match.groups.key;
      let value = match.groups.unquoted ?? match.groups.quoted ?? match.groups.singleQuoted ?? '';
      if (key.toLowerCase() === 'width' && /^\d+$/.test(value)) value += 'px';
      if (key.toLowerCase() === 'height' && /^\d+$/.test(value)) value += 'px';
      if (parsed.properties === undefined) parsed.properties = {};
      parsed.properties[key] = value;
    }
  }
  return parsed;
}
