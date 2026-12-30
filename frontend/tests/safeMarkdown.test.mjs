import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseInlineMarkdown,
  parseMarkdownBlocks,
} from '../src/utils/safeMarkdown.js';

test('parseInlineMarkdown handles bold, inline code, and plain text safely', () => {
  const tokens = parseInlineMarkdown('Use **Backend** with `FastAPI` and **SQLModel**.');
  assert.deepEqual(tokens, [
    { type: 'text', value: 'Use ' },
    { type: 'bold', value: 'Backend' },
    { type: 'text', value: ' with ' },
    { type: 'code', value: 'FastAPI' },
    { type: 'text', value: ' and ' },
    { type: 'bold', value: 'SQLModel' },
    { type: 'text', value: '.' },
  ]);
});

test('parseMarkdownBlocks parses headings, paragraphs, unordered lists, and ordered lists', () => {
  const md = [
    '### Architecture Overview',
    '',
    'This app uses **React** and `Vite`.',
    '',
    '- **Backend**: FastAPI service',
    '- **Frontend**: React UI',
    '',
    '1. Ingest repository',
    '2. Build `AST` graph',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks.length, 4);
  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[0].level, 3);
  assert.deepEqual(blocks[0].tokens, [{ type: 'text', value: 'Architecture Overview' }]);

  assert.equal(blocks[1].type, 'paragraph');
  assert.equal(blocks[2].type, 'ul');
  assert.equal(blocks[2].items.length, 2);
  assert.deepEqual(blocks[2].items[0][0], { type: 'bold', value: 'Backend' });

  assert.equal(blocks[3].type, 'ol');
  assert.equal(blocks[3].items.length, 2);
  assert.deepEqual(blocks[3].items[1], [
    { type: 'text', value: 'Build ' },
    { type: 'code', value: 'AST' },
    { type: 'text', value: ' graph' },
  ]);
});

test('parseMarkdownBlocks treats raw HTML, scripts, and unsupported syntax as plain text', () => {
  const payload = '<script>alert("xss")</script> and <img src=x onerror=alert(1)> [link](javascript:alert(1))';
  const blocks = parseMarkdownBlocks(payload);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'paragraph');
  assert.deepEqual(blocks[0].lines[0], [{ type: 'text', value: payload }]);
});
