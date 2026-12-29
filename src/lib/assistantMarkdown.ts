import { safeHttpUrl } from './url';

export type InlineNode =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: InlineNode[] }
  | { type: 'em'; children: InlineNode[] }
  | { type: 'del'; children: InlineNode[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; children: InlineNode[] }
  | { type: 'br' };

export interface MarkdownListItem {
  children: InlineNode[];
  sublists?: MarkdownListBlock[];
}

export interface MarkdownListBlock {
  type: 'list';
  ordered: boolean;
  start?: number;
  items: MarkdownListItem[];
}

export type TableAlignment = 'left' | 'center' | 'right' | null;

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; children: InlineNode[] }
  | { type: 'paragraph'; children: InlineNode[] }
  | MarkdownListBlock
  | { type: 'blockquote'; blocks: MarkdownBlock[] }
  | { type: 'code'; language?: string; code: string }
  | { type: 'hr' }
  | {
      type: 'table';
      headers: InlineNode[][];
      alignments: TableAlignment[];
      rows: InlineNode[][][];
    };

const MAX_INLINE_DEPTH = 6;
const MAX_BLOCK_DEPTH = 6;

const HEADING_RE = /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/;
const HR_RE = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const FENCE_RE = /^\s*(`{3,}|~{3,})(.*)$/;
const BLOCKQUOTE_RE = /^\s*>\s?(.*)$/;
const UNORDERED_ITEM_RE = /^([ \t]*)([-*+•])\s+(.*)$/;
const ORDERED_ITEM_RE = /^([ \t]*)(\d+)[.)]\s+(.*)$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const SINGLE_COL_TABLE_SEP_RE = /^\s*\|\s*:?-{3,}:?\s*\|\s*$/;
const ESCAPABLE_RE = /^[\\`*_{}[\]()#+\-.!~|]/;

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[A-Za-z0-9]/.test(ch));
}

function measureIndent(raw: string): number {
  let indent = 0;
  for (const ch of raw) {
    indent += ch === '\t' ? 2 : 1;
  }
  return indent;
}

function isEscaped(src: string, idx: number): boolean {
  let backslashes = 0;
  let i = idx - 1;
  while (i >= 0 && src[i] === '\\') {
    backslashes += 1;
    i -= 1;
  }
  return backslashes % 2 === 1;
}

function countUnescapedSingleStars(src: string): number {
  let count = 0;
  for (let i = 0; i < src.length; i += 1) {
    if (src[i] === '*' && !isEscaped(src, i)) {
      if (src[i + 1] === '*') {
        while (src[i] === '*') i += 1;
        i -= 1;
      } else {
        count += 1;
      }
    }
  }
  return count;
}

function findClosingDelimiter(
  src: string,
  from: number,
  delim: string,
  requireWordBoundary: boolean
): number {
  const len = delim.length;
  let i = from;
  while (i <= src.length - len) {
    const idx = src.indexOf(delim, i);
    if (idx === -1) return -1;
    if (isEscaped(src, idx)) {
      i = idx + 1;
      continue;
    }

    // For ** ending at a run of *** when inner content has an unclosed single *,
    // shift closing ** right by 1 so the first * closes the inner *italic*.
    if (delim === '**' && src[idx + 2] === '*' && src[idx + 3] !== '*') {
      const inner = src.slice(from, idx);
      if (countUnescapedSingleStars(inner) % 2 === 1) {
        const shifted = idx + 1;
        if (shifted > from && !/\s/.test(src[shifted - 1])) {
          return shifted;
        }
      }
    }

    // Avoid matching ** or *** when looking for a single * (or __ for _)
    if (len === 1) {
      const prevSame = idx > from && src[idx - 1] === delim;
      const nextSame = src[idx + 1] === delim;
      if (prevSame || nextSame) {
        i = idx + 1;
        continue;
      }
    }

    const prevChar = src[idx - 1];
    const nextChar = src[idx + len];
    const validEnd = idx > from && prevChar !== undefined && !/\s/.test(prevChar);
    const boundaryOk = !requireWordBoundary || !isWordChar(nextChar);

    if (validEnd && boundaryOk) {
      return idx;
    }
    i = idx + 1;
  }
  return -1;
}

function findMatchingLinkUrl(src: string, openParenIdx: number): { url: string; endIdx: number } | null {
  let depth = 0;
  let i = openParenIdx + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\' && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      if (depth === 0) {
        const rawUrl = src.slice(openParenIdx + 1, i).trim();
        // Strip optional title like (https://example.com "Title")
        const urlToken = rawUrl.split(/\s+/)[0] ?? '';
        return { url: urlToken.replace(/^<(.+)>$/, '$1'), endIdx: i + 1 };
      }
      depth -= 1;
    } else if (ch === '\n') {
      return null;
    }
    i += 1;
  }
  return null;
}

function findMatchingBracket(src: string, openIdx: number): number {
  let depth = 0;
  let i = openIdx + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\' && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      if (depth === 0) return i;
      depth -= 1;
    } else if (ch === '\n') {
      return -1;
    }
    i += 1;
  }
  return -1;
}

function pushText(nodes: InlineNode[], text: string) {
  if (!text) return;
  const last = nodes[nodes.length - 1];
  if (last && last.type === 'text') {
    last.text += text;
  } else {
    nodes.push({ type: 'text', text });
  }
}

export function parseInlineMarkdown(input: string, depth = 0): InlineNode[] {
  if (!input) return [];
  if (depth >= MAX_INLINE_DEPTH) {
    return [{ type: 'text', text: input }];
  }

  const nodes: InlineNode[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    // Hard/soft line break within a paragraph or list item
    if (ch === '\n') {
      nodes.push({ type: 'br' });
      i += 1;
      continue;
    }

    // Backslash escape
    if (ch === '\\' && i + 1 < input.length && ESCAPABLE_RE.test(input[i + 1])) {
      pushText(nodes, input[i + 1]);
      i += 2;
      continue;
    }

    // Inline code (`...` or ``...``)
    if (ch === '`') {
      let ticks = 1;
      while (input[i + ticks] === '`') ticks += 1;
      const delim = '`'.repeat(ticks);
      const closeIdx = input.indexOf(delim, i + ticks);
      if (closeIdx !== -1) {
        let codeText = input.slice(i + ticks, closeIdx);
        if (codeText.length >= 2 && codeText.startsWith(' ') && codeText.endsWith(' ') && codeText.trim()) {
          codeText = codeText.slice(1, -1);
        }
        nodes.push({ type: 'code', text: codeText });
        i = closeIdx + ticks;
        continue;
      }
      pushText(nodes, delim);
      i += ticks;
      continue;
    }

    // Markdown link: [label](url)
    if (ch === '[') {
      const closeBracket = findMatchingBracket(input, i);
      if (closeBracket !== -1 && input[closeBracket + 1] === '(') {
        const matchedUrl = findMatchingLinkUrl(input, closeBracket + 1);
        if (matchedUrl && matchedUrl.url) {
          const label = input.slice(i + 1, closeBracket);
          const safeHref = safeHttpUrl(matchedUrl.url);
          const labelChildren = parseInlineMarkdown(label, depth + 1);
          if (safeHref) {
            nodes.push({
              type: 'link',
              href: safeHref,
              children: labelChildren.length > 0 ? labelChildren : [{ type: 'text', text: safeHref }]
            });
          } else {
            // Unsafe protocol (e.g. javascript:) — render label text without a link
            for (const child of labelChildren) {
              if (child.type === 'text') {
                pushText(nodes, child.text);
              } else {
                nodes.push(child);
              }
            }
          }
          i = matchedUrl.endIdx;
          continue;
        }
      }
    }

    // Bare HTTP(S) URL autolink
    if (
      (ch === 'h' || ch === 'H') &&
      (input.startsWith('https://', i) || input.startsWith('http://', i)) &&
      (i === 0 || /[\s([{"']/.test(input[i - 1]))
    ) {
      const urlMatch = input.slice(i).match(/^https?:\/\/[^\s<>]+/);
      if (urlMatch) {
        let rawUrl = urlMatch[0];
        // Trim trailing sentence punctuation, keeping balanced parentheses
        while (rawUrl.length > 0) {
          const last = rawUrl[rawUrl.length - 1];
          if (/[.,;:!?'"\]]/.test(last)) {
            rawUrl = rawUrl.slice(0, -1);
          } else if (last === ')') {
            const opens = (rawUrl.match(/\(/g) ?? []).length;
            const closes = (rawUrl.match(/\)/g) ?? []).length;
            if (closes > opens) {
              rawUrl = rawUrl.slice(0, -1);
            } else {
              break;
            }
          } else {
            break;
          }
        }
        const safeHref = safeHttpUrl(rawUrl);
        if (safeHref) {
          nodes.push({
            type: 'link',
            href: safeHref,
            children: [{ type: 'text', text: rawUrl }]
          });
          i += rawUrl.length;
          continue;
        }
      }
    }

    // Bold + italic: ***text*** or ___text___
    if (
      (input.startsWith('***', i) && input[i + 3] && !/\s/.test(input[i + 3])) ||
      (input.startsWith('___', i) &&
        !isWordChar(input[i - 1]) &&
        input[i + 3] &&
        !/\s/.test(input[i + 3]))
    ) {
      const delim = input.slice(i, i + 3);
      const closeIdx = findClosingDelimiter(input, i + 3, delim, delim === '___');
      if (closeIdx !== -1) {
        const inner = input.slice(i + 3, closeIdx);
        nodes.push({
          type: 'strong',
          children: [{ type: 'em', children: parseInlineMarkdown(inner, depth + 1) }]
        });
        i = closeIdx + 3;
        continue;
      }
    }

    // Bold: **text** or __text__
    if (
      (input.startsWith('**', i) && input[i + 2] && !/\s/.test(input[i + 2])) ||
      (input.startsWith('__', i) &&
        !isWordChar(input[i - 1]) &&
        input[i + 2] &&
        !/\s/.test(input[i + 2]))
    ) {
      const delim = input.slice(i, i + 2);
      const closeIdx = findClosingDelimiter(input, i + 2, delim, delim === '__');
      if (closeIdx !== -1) {
        const inner = input.slice(i + 2, closeIdx);
        nodes.push({
          type: 'strong',
          children: parseInlineMarkdown(inner, depth + 1)
        });
        i = closeIdx + 2;
        continue;
      }
    }

    // Strikethrough: ~~text~~
    if (input.startsWith('~~', i) && input[i + 2] && !/\s/.test(input[i + 2])) {
      const closeIdx = findClosingDelimiter(input, i + 2, '~~', false);
      if (closeIdx !== -1) {
        const inner = input.slice(i + 2, closeIdx);
        nodes.push({
          type: 'del',
          children: parseInlineMarkdown(inner, depth + 1)
        });
        i = closeIdx + 2;
        continue;
      }
    }

    // Italic: *text* or _text_
    if (
      (ch === '*' && input[i + 1] !== '*' && input[i + 1] && !/\s/.test(input[i + 1])) ||
      (ch === '_' &&
        input[i + 1] !== '_' &&
        !isWordChar(input[i - 1]) &&
        input[i + 1] &&
        !/\s/.test(input[i + 1]))
    ) {
      const closeIdx = findClosingDelimiter(input, i + 1, ch, ch === '_');
      if (closeIdx !== -1) {
        const inner = input.slice(i + 1, closeIdx);
        nodes.push({
          type: 'em',
          children: parseInlineMarkdown(inner, depth + 1)
        });
        i = closeIdx + 1;
        continue;
      }
    }

    pushText(nodes, ch);
    i += 1;
  }

  return nodes;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !isEscaped(trimmed, trimmed.length - 1)) {
    trimmed = trimmed.slice(0, -1);
  }

  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
    } else if (trimmed[i] === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += trimmed[i];
    }
  }
  cells.push(current.trim());
  return cells;
}

function isTableStart(lines: string[], idx: number): boolean {
  if (idx + 1 >= lines.length) return false;
  const header = lines[idx];
  const sep = lines[idx + 1];
  if (!header.includes('|')) return false;
  return TABLE_SEP_RE.test(sep) || SINGLE_COL_TABLE_SEP_RE.test(sep);
}

function parseTableAlignments(sepLine: string): TableAlignment[] {
  return splitTableRow(sepLine).map((cell) => {
    const t = cell.trim();
    const left = t.startsWith(':');
    const right = t.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    if (left) return 'left';
    return null;
  });
}

function matchListLine(
  line: string
): { indent: number; ordered: boolean; start?: number; content: string } | null {
  if (HR_RE.test(line)) return null;
  const unordered = line.match(UNORDERED_ITEM_RE);
  if (unordered) {
    return {
      indent: measureIndent(unordered[1]),
      ordered: false,
      content: unordered[3]
    };
  }
  const ordered = line.match(ORDERED_ITEM_RE);
  if (ordered) {
    return {
      indent: measureIndent(ordered[1]),
      ordered: true,
      start: Number(ordered[2]),
      content: ordered[3]
    };
  }
  return null;
}

function isBlockStart(lines: string[], idx: number): boolean {
  const line = lines[idx];
  if (!line.trim()) return true;
  if (FENCE_RE.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (matchListLine(line) !== null) return true;
  if (isTableStart(lines, idx)) return true;
  return false;
}

export function parseMarkdownBlocks(rawText: string, depth = 0): MarkdownBlock[] {
  const normalized = rawText.replace(/\r\n?/g, '\n');
  if (!normalized.trim()) return [];
  if (depth >= MAX_BLOCK_DEPTH) {
    return [{ type: 'paragraph', children: parseInlineMarkdown(normalized.trim()) }];
  }

  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(FENCE_RE);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      const language = fenceMatch[2].trim().split(/\s+/)[0] || undefined;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const closeLine = lines[i];
        const trimmedClose = closeLine.trim();
        if (
          trimmedClose.length >= fenceLen &&
          trimmedClose.split('').every((c) => c === fenceChar)
        ) {
          i += 1;
          break;
        }
        codeLines.push(closeLine);
        i += 1;
      }
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    // Heading
    const headingMatch = line.match(HEADING_RE);
    if (headingMatch) {
      const level = Math.min(6, Math.max(1, headingMatch[1].length)) as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({
        type: 'heading',
        level,
        children: parseInlineMarkdown(headingMatch[2].trim())
      });
      i += 1;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Blockquote
    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qm = lines[i].match(BLOCKQUOTE_RE);
        if (!qm) break;
        quoteLines.push(qm[1]);
        i += 1;
      }
      blocks.push({
        type: 'blockquote',
        blocks: parseMarkdownBlocks(quoteLines.join('\n'), depth + 1)
      });
      continue;
    }

    // GFM pipe table
    if (isTableStart(lines, i)) {
      const headerCells = splitTableRow(lines[i]);
      const alignments = parseTableAlignments(lines[i + 1]);
      const colCount = Math.max(headerCells.length, alignments.length);
      const paddedHeaders = Array.from({ length: colCount }, (_, c) =>
        parseInlineMarkdown(headerCells[c] ?? '')
      );
      const paddedAligns: TableAlignment[] = Array.from(
        { length: colCount },
        (_, c) => alignments[c] ?? null
      );

      i += 2;
      const rows: InlineNode[][][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        if (FENCE_RE.test(lines[i]) || HEADING_RE.test(lines[i])) break;
        const rowCells = splitTableRow(lines[i]);
        rows.push(
          Array.from({ length: colCount }, (_, c) => parseInlineMarkdown(rowCells[c] ?? ''))
        );
        i += 1;
      }

      blocks.push({
        type: 'table',
        headers: paddedHeaders,
        alignments: paddedAligns,
        rows
      });
      continue;
    }

    // List (ordered / unordered, with nested sublists)
    const firstListItem = matchListLine(line);
    if (firstListItem) {
      const rootList: MarkdownListBlock = {
        type: 'list',
        ordered: firstListItem.ordered,
        ...(firstListItem.ordered && firstListItem.start !== undefined && firstListItem.start !== 1
          ? { start: firstListItem.start }
          : {}),
        items: []
      };

      const rawItemsByList = new Map<MarkdownListBlock, string[]>();
      rawItemsByList.set(rootList, []);
      const stack: Array<{ indent: number; list: MarkdownListBlock }> = [
        { indent: firstListItem.indent, list: rootList }
      ];

      while (i < lines.length) {
        const curLine = lines[i];

        // Allow a single blank line inside a list if the next non-blank line continues the list
        if (!curLine.trim()) {
          let lookahead = i + 1;
          while (lookahead < lines.length && !lines[lookahead].trim()) {
            lookahead += 1;
          }
          if (lookahead < lines.length) {
            const nextMatch = matchListLine(lines[lookahead]);
            if (
              nextMatch &&
              (nextMatch.indent > stack[0].indent ||
                (nextMatch.indent === stack[0].indent && nextMatch.ordered === stack[0].list.ordered))
            ) {
              i = lookahead;
              continue;
            }
          }
          break;
        }

        const itemMatch = matchListLine(curLine);
        if (itemMatch) {
          // If indent is shallower than root list or same indent as root with different list type, stop this list
          if (
            itemMatch.indent < stack[0].indent ||
            (itemMatch.indent === stack[0].indent && itemMatch.ordered !== stack[0].list.ordered)
          ) {
            break;
          }

          // Pop nested stacks whose indent is deeper than this item
          while (stack.length > 1 && itemMatch.indent < stack[stack.length - 1].indent) {
            stack.pop();
          }

          const top = stack[stack.length - 1];
          if (itemMatch.indent > top.indent && top.list.items.length > 0) {
            // Start a nested sublist inside the previous item
            const parentItem = top.list.items[top.list.items.length - 1];
            const subList: MarkdownListBlock = {
              type: 'list',
              ordered: itemMatch.ordered,
              ...(itemMatch.ordered && itemMatch.start !== undefined && itemMatch.start !== 1
                ? { start: itemMatch.start }
                : {}),
              items: [{ children: [] }]
            };
            parentItem.sublists = parentItem.sublists ? [...parentItem.sublists, subList] : [subList];
            rawItemsByList.set(subList, [itemMatch.content]);
            stack.push({ indent: itemMatch.indent, list: subList });
          } else if (itemMatch.ordered !== top.list.ordered && stack.length > 1) {
            // Switching ordered/unordered at a nested level: attach sibling sublist to parent item
            stack.pop();
            const parentTop = stack[stack.length - 1];
            const parentItem = parentTop.list.items[parentTop.list.items.length - 1];
            const subList: MarkdownListBlock = {
              type: 'list',
              ordered: itemMatch.ordered,
              ...(itemMatch.ordered && itemMatch.start !== undefined && itemMatch.start !== 1
                ? { start: itemMatch.start }
                : {}),
              items: [{ children: [] }]
            };
            parentItem.sublists = parentItem.sublists ? [...parentItem.sublists, subList] : [subList];
            rawItemsByList.set(subList, [itemMatch.content]);
            stack.push({ indent: itemMatch.indent, list: subList });
          } else {
            top.list.items.push({ children: [] });
            const raws = rawItemsByList.get(top.list);
            if (raws) {
              raws.push(itemMatch.content);
            }
          }

          i += 1;
          continue;
        }

        // Indented continuation line belonging to the current list item
        if (!isBlockStart(lines, i)) {
          const lineIndent = measureIndent(curLine.match(/^([ \t]*)/)?.[1] ?? '');
          const top = stack[stack.length - 1];
          const raws = rawItemsByList.get(top.list);
          if (lineIndent > top.indent && raws && raws.length > 0) {
            raws[raws.length - 1] += `\n${curLine.trim()}`;
            i += 1;
            continue;
          }
        }

        break;
      }

      const finalizeList = (list: MarkdownListBlock) => {
        const raws = rawItemsByList.get(list) ?? [];
        list.items.forEach((item, idx) => {
          item.children = parseInlineMarkdown(raws[idx] ?? '');
          if (item.sublists) {
            item.sublists.forEach(finalizeList);
          }
        });
      };

      finalizeList(rootList);
      blocks.push(rootList);
      continue;
    }

    // Paragraph: collect contiguous non-block lines
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length && !isBlockStart(lines, i)) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({
      type: 'paragraph',
      children: parseInlineMarkdown(paraLines.join('\n'))
    });
  }

  return blocks;
}

function inlineNodesToPlainText(nodes: InlineNode[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
        case 'code':
          return node.text;
        case 'br':
          return ' ';
        case 'strong':
        case 'em':
        case 'del':
        case 'link':
          return inlineNodesToPlainText(node.children);
      }
    })
    .join('');
}

function blocksToPlainText(blocks: MarkdownBlock[]): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case 'heading':
        case 'paragraph':
          return inlineNodesToPlainText(block.children);
        case 'list':
          return block.items
            .map((item) => {
              const head = inlineNodesToPlainText(item.children);
              const sub = item.sublists ? blocksToPlainText(item.sublists) : '';
              return sub ? `${head}. ${sub}` : head;
            })
            .join('. ');
        case 'blockquote':
          return blocksToPlainText(block.blocks);
        case 'code':
          return block.code;
        case 'hr':
          return '';
        case 'table':
          return [
            block.headers.map(inlineNodesToPlainText).join(', '),
            ...block.rows.map((r) => r.map(inlineNodesToPlainText).join(', '))
          ].join('. ');
      }
    })
    .filter(Boolean)
    .join('. ');
}

/**
 * Strips Markdown formatting into clean spoken/plain text (e.g. for Read Aloud TTS).
 */
export function markdownToPlainText(markdown: string): string {
  const blocks = parseMarkdownBlocks(markdown);
  return blocksToPlainText(blocks)
    .replace(/\s+/g, ' ')
    .replace(/\.\s*\./g, '.')
    .trim();
}
