/**
 * Safe, zero-dependency Markdown parser returning plain structured tokens for React JSX rendering.
 * Never outputs raw HTML and never executes untrusted content.
 *
 * Supported block syntax:
 * - Headings (# .. ######)
 * - Unordered lists (- item / * item)
 * - Ordered lists (1. item)
 * - Paragraphs (preserving single line breaks)
 *
 * Supported inline syntax:
 * - Bold (**text**)
 * - Inline code (`code`)
 */

const INLINE_TOKEN_RE = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
const HEADING_RE = /^(#{1,6})\s+(.+)$/;
const UL_ITEM_RE = /^\s*[-*]\s+(.+)$/;
const OL_ITEM_RE = /^\s*\d+\.\s+(.+)$/;

export function parseInlineMarkdown(text) {
  const input = String(text ?? '');
  if (!input) return [];

  const tokens = [];
  let lastIndex = 0;

  INLINE_TOKEN_RE.lastIndex = 0;
  let match;
  while ((match = INLINE_TOKEN_RE.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: input.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('`') && raw.endsWith('`') && raw.length >= 2) {
      tokens.push({ type: 'code', value: raw.slice(1, -1) });
    } else if (raw.startsWith('**') && raw.endsWith('**') && raw.length >= 4) {
      tokens.push({ type: 'bold', value: raw.slice(2, -2) });
    } else {
      tokens.push({ type: 'text', value: raw });
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: 'text', value: input.slice(lastIndex) });
  }
  return tokens;
}

export function parseMarkdownBlocks(text) {
  const input = String(text ?? '').replace(/\r\n/g, '\n');
  if (!input.trim()) return [];

  const lines = input.split('\n');
  const blocks = [];
  let paragraphLines = [];
  let listType = null;
  let listItems = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    blocks.push({
      type: 'paragraph',
      lines: paragraphLines.map((line) => parseInlineMarkdown(line)),
    });
    paragraphLines = [];
  };

  const flushList = () => {
    if (!listType || listItems.length === 0) return;
    blocks.push({
      type: listType,
      items: listItems.map((item) => parseInlineMarkdown(item)),
    });
    listType = null;
    listItems = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    const headingMatch = HEADING_RE.exec(trimmed);
    if (headingMatch) {
      flushParagraph();
      flushList();
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        tokens: parseInlineMarkdown(headingMatch[2]),
      });
      continue;
    }

    const ulMatch = UL_ITEM_RE.exec(rawLine);
    if (ulMatch) {
      flushParagraph();
      if (listType !== 'ul') {
        flushList();
        listType = 'ul';
      }
      listItems.push(ulMatch[1]);
      continue;
    }

    const olMatch = OL_ITEM_RE.exec(rawLine);
    if (olMatch) {
      flushParagraph();
      if (listType !== 'ol') {
        flushList();
        listType = 'ol';
      }
      listItems.push(olMatch[1]);
      continue;
    }

    flushList();
    paragraphLines.push(rawLine);
  }

  flushParagraph();
  flushList();
  return blocks;
}
