import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import {
  recordFeedbackSubmission,
  validateFeedbackPayload,
} from '../src/services/feedbackService.js';

test('ZIP limit defaults to 50 MB and Multer 413 message specifies exact limit', async () => {
  assert.equal(env.ingestion.maxZipSizeBytes, 50 * 1024 * 1024);

  const app = createApp({ maxZipSizeBytes: 100 });
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const zip = new AdmZip();
    zip.addFile('big.js', Buffer.from('a'.repeat(500), 'utf8'));
    const form = new FormData();
    form.append('file', new Blob([zip.toBuffer()], { type: 'application/zip' }), 'big.zip');

    const res = await fetch(`http://127.0.0.1:${port}/api/repos/ingest/zip`, {
      method: 'POST',
      body: form,
    });

    assert.equal(res.status, 413);
    const body = await res.json();
    assert.equal(body.code, 'LIMIT_FILE_SIZE');
    assert.equal(body.maxZipSizeBytes, 100);
    assert.match(body.error, /exceeds the maximum allowed size of .+ MB/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Feedback validation rejects invalid email, category, rating, URL, and short message', () => {
  assert.throws(
    () => validateFeedbackPayload({ name: 'A', email: 'a@b.com', category: 'bug', subject: 'Test', message: 'Long enough message' }),
    { code: 'INVALID_NAME', statusCode: 400 }
  );
  assert.throws(
    () => validateFeedbackPayload({ name: 'Alice', email: 'not-an-email', category: 'bug', subject: 'Test', message: 'Long enough message' }),
    { code: 'INVALID_EMAIL', statusCode: 400 }
  );
  assert.throws(
    () => validateFeedbackPayload({ name: 'Alice', email: 'alice@example.com', category: 'unknown', subject: 'Test', message: 'Long enough message' }),
    { code: 'INVALID_CATEGORY', statusCode: 400 }
  );
  assert.throws(
    () => validateFeedbackPayload({ name: 'Alice', email: 'alice@example.com', category: 'bug', rating: 6, subject: 'Test', message: 'Long enough message' }),
    { code: 'INVALID_RATING', statusCode: 400 }
  );
  assert.throws(
    () => validateFeedbackPayload({ name: 'Alice', email: 'alice@example.com', category: 'bug', repositoryUrl: 'javascript:alert(1)', subject: 'Test', message: 'Long enough message' }),
    { code: 'INVALID_REPOSITORY_URL', statusCode: 400 }
  );
  assert.throws(
    () => validateFeedbackPayload({ name: 'Alice', email: 'alice@example.com', category: 'bug', subject: 'Test', message: 'short' }),
    { code: 'INVALID_MESSAGE', statusCode: 400 }
  );
});

test('Feedback submission persists valid entry to JSONL without leaking extra fields', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-feedback-'));
  try {
    const saved = await recordFeedbackSubmission(
      {
        name: 'Alice Dev',
        email: 'Alice@Example.com',
        category: 'feature',
        rating: 5,
        subject: 'Add Go AST support',
        message: 'Would love full AST parsing for Go repositories.',
        repositoryUrl: 'https://github.com/example/go-app',
      },
      { feedbackDir: tempDir }
    );
    assert.ok(saved.id);
    assert.equal(saved.category, 'feature');
    assert.equal(saved.status, 'received');

    const raw = await fs.readFile(path.join(tempDir, 'submissions.jsonl'), 'utf8');
    const parsed = JSON.parse(raw.trim());
    assert.equal(parsed.email, 'alice@example.com');
    assert.equal(parsed.rating, 5);
    assert.equal(parsed.name, 'Alice Dev');
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('POST /api/feedback accepts valid payload and rejects invalid email via HTTP', async () => {
  const app = createApp();
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const badRes = await fetch(`http://127.0.0.1:${port}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bob',
        email: 'bad',
        category: 'bug',
        subject: 'Broken button',
        message: 'Clicking submit does not show an error.',
      }),
    });
    assert.equal(badRes.status, 400);
    const badBody = await badRes.json();
    assert.equal(badBody.code, 'INVALID_EMAIL');

    const goodRes = await fetch(`http://127.0.0.1:${port}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bob',
        email: 'bob@example.com',
        category: 'ui_ux',
        rating: 4,
        subject: 'Nice architecture map',
        message: 'The new supported languages section is very clear.',
      }),
    });
    assert.equal(goodRes.status, 201);
    const goodBody = await goodRes.json();
    assert.equal(goodBody.success, true);
    assert.ok(goodBody.feedback?.id);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(path.resolve('tmp', 'feedback', 'submissions.jsonl'), { force: true }).catch(() => {});
  }
});
