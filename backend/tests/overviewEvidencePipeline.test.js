import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';
import { buildRepositoryProfile } from '../src/services/repositoryProfileService.js';
import { retrieveRepositoryContext } from '../src/services/repositoryContextService.js';
import { askRepositoryAssistant } from '../src/services/repositoryChatService.js';
import { QUERY_MODES } from '../src/services/questionClassifier.js';

function makeMockGemini(capturedPrompts, responseFactory) {
  return {
    apiKey: 'test-key-mock',
    model: 'mock-gemini',
    generateContent: async (req) => {
      capturedPrompts.push(req);
      return responseFactory(req);
    },
  };
}

/**
 * Creates a synthetic Nettacker-style Python/Flask repository with >60 discovered files
 * so README.md, pyproject.toml, and scanner.py fall alphabetically past index 60.
 */
async function createLargeFlaskRepoSession() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aevryn-overview-evidence-'));

  // 65 alphabetical filler modules under api/ so README.md, pyproject.toml, and scanner.py > index 60
  await fs.mkdir(path.join(dir, 'api'), { recursive: true });
  for (let i = 0; i < 65; i += 1) {
    const idx = String(i).padStart(2, '0');
    await fs.writeFile(
      path.join(dir, 'api', `handler_${idx}.py`),
      `def handle_${idx}():\n    return {"id": ${i}}\n`
    );
  }

  await fs.writeFile(
    path.join(dir, 'api', 'engine.py'),
    'from flask import Flask\napp = Flask(__name__)\n\n@app.route("/scan")\ndef run_scan():\n    return {"ok": True}\n'
  );

  // Badge-heavy README with setext underline (only 6 lines total!)
  await fs.writeFile(
    path.join(dir, 'README.md'),
    [
      'NetScanner',
      '==========',
      '[![Build Status](https://example.com/ci.svg)](https://example.com/ci)',
      '![Logo](https://example.com/logo.png)',
      '<a href="https://example.com"><img src="https://example.com/badge.svg" alt="badge"></a>',
      'Automated reconnaissance and vulnerability scanning tool for security engineers.',
    ].join('\n')
  );

  // Manifest beyond index 60 (only 6 lines total!)
  await fs.writeFile(
    path.join(dir, 'pyproject.toml'),
    [
      '[project]',
      'name = "netscanner"',
      'version = "1.2.0"',
      'description = "Automated network reconnaissance and vulnerability scanner."',
      'dependencies = ["flask>=3.0"]',
      'requires-python = ">=3.11"',
    ].join('\n')
  );

  // Entry point matching project stem, beyond index 60
  await fs.writeFile(
    path.join(dir, 'netscanner.py'),
    'from api.engine import app\n\nif __name__ == "__main__":\n    app.run()\n'
  );

  // Excluded secret file
  await fs.writeFile(path.join(dir, '.env'), 'SECRET_KEY=should-never-leak\n');

  const discovery = await discoverRepositoryFiles(dir);
  const analysisContext = {
    parsedFiles: [
      {
        relativePath: 'api/engine.py',
        language: 'python',
        functions: [{ name: 'run_scan', startLine: 4, endLine: 6 }],
        classes: [],
        components: [],
        routes: [{ method: 'GET', path: '/scan', line: 4 }],
        imports: [{ source: 'flask' }],
      },
    ],
  };

  const session = {
    id: 'sess-flask-large',
    name: 'netscanner',
    source: 'github',
    tempDir: dir,
    repoDir: dir,
    discovery,
    parsedFiles: analysisContext.parsedFiles,
    graph: {
      nodes: [
        { id: 'repo:netscanner', type: 'repository', label: 'netscanner', relativePath: '' },
        { id: 'file:api/engine.py', type: 'file', label: 'engine.py', relativePath: 'api/engine.py', startLine: 1, endLine: 6 },
        { id: 'fn:run_scan', type: 'function', label: 'run_scan', relativePath: 'api/engine.py', startLine: 4, endLine: 6 },
      ],
      edges: [
        { source: 'file:api/engine.py', target: 'fn:run_scan', type: 'DEFINES' },
      ],
    },
    analysis: {
      analyzedFiles: discovery.files.length,
      pendingFiles: 0,
      totalFunctions: 1,
      totalClasses: 0,
      totalComponents: 0,
      totalRoutes: 1,
      totalDependencies: 1,
    },
  };

  session.profile = await buildRepositoryProfile(session, analysisContext);
  session.analysis.profile = session.profile;

  return { session, dir };
}

test('Overview evidence pipeline: strips README badge noise, prioritizes README/manifest/entry, and keeps files bounded', async () => {
  const { session, dir } = await createLargeFlaskRepoSession();
  try {
    assert.ok(session.discovery.files.length > 60, 'fixture must contain >60 discovered files');
    assert.ok(session.profile.readme?.summary, 'README summary should be extracted');
    assert.ok(
      session.profile.readme.summary.includes('Automated reconnaissance'),
      `expected project description in README summary, got: ${session.profile.readme.summary}`
    );
    assert.ok(!session.profile.readme.summary.includes('Build Status'), 'linked badge markdown must be stripped');
    assert.ok(!session.profile.readme.summary.includes('===='), 'setext underline must be stripped');
    assert.ok(!session.profile.readme.summary.includes('<img'), 'HTML badge tag must be stripped');

    const ctx = await retrieveRepositoryContext(session, 'What is the project about?');
    assert.equal(ctx.repository.files.length, 60, 'prompt repository.files slice must remain bounded at 60');
    assert.ok(!ctx.repository.files.includes('pyproject.toml'), 'fixture precondition: pyproject.toml is past index 60');
    assert.ok(ctx.repository.profile.manifestPaths.includes('pyproject.toml'), 'manifestPaths must retain pyproject.toml');

    const excerptPaths = ctx.sourceExcerpts.map((e) => e.filePath);
    assert.ok(excerptPaths.includes('README.md'), `expected README.md in excerpts, got ${excerptPaths.join(', ')}`);
    assert.ok(excerptPaths.includes('pyproject.toml'), `expected pyproject.toml in excerpts, got ${excerptPaths.join(', ')}`);
    assert.ok(excerptPaths.includes('netscanner.py'), `expected netscanner.py entry point in excerpts, got ${excerptPaths.join(', ')}`);

    // Verify maxExcerptFiles option is respected in priority doc insertion
    const ctxSmall = await retrieveRepositoryContext(session, 'What is the project about?', {
      maxExcerptFiles: 2,
    });
    assert.equal(ctxSmall.sourceExcerpts.length, 2);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Overview evidence pipeline: returns visible README & pyproject.toml citations, clamps bounds, and tracks dropped citations', async () => {
  const { session, dir } = await createLargeFlaskRepoSession();
  try {
    const prompts = [];
    const res = await askRepositoryAssistant(session, 'What is the project about?', {
      geminiDeps: makeMockGemini(prompts, () => ({
        text: JSON.stringify({
          answer: 'NetScanner automates reconnaissance and vulnerability scanning using Flask.',
          evidence: [
            {
              filePath: 'README.md',
              lineStart: 6,
              lineEnd: 999, // exceeds 6-line README — must be clamped
              description: 'Describes project purpose.',
            },
            {
              filePath: 'pyproject.toml',
              lineStart: 1,
              lineEnd: 5,
              description: 'Declares project metadata and Flask dependency.',
            },
            {
              filePath: 'does/not/exist.py',
              lineStart: 1,
              lineEnd: 2,
              description: 'Hallucinated file.',
            },
            {
              filePath: '.env',
              lineStart: 1,
              lineEnd: 1,
              description: 'Excluded secret file.',
            },
          ],
          filesReferenced: ['README.md', 'pyproject.toml', 'does/not/exist.py', '.env'],
          confidence: 'medium',
          limitations: [],
          followUpSuggestions: [],
        }),
      })),
    });

    assert.equal(res.evidence.length, 2, 'overview citations must be visible by default');
    assert.deepEqual(res.filesReferenced.sort(), ['README.md', 'pyproject.toml']);
    assert.equal(res.droppedEvidenceCount, 2, 'nonexistent and excluded citations must be counted as dropped');
    assert.equal(res.conversationContext.internalEvidenceCount, 2);
    assert.equal(res.conversationContext.internalFilesCount, 2);
    assert.equal(res.conversationContext.visibleEvidenceCount, 2);
    assert.equal(res.confidence, 'medium');

    const readmeEv = res.evidence.find((e) => e.filePath === 'README.md');
    assert.ok(readmeEv, 'README.md citation must be preserved');
    assert.equal(readmeEv.lineStart, 6);
    assert.equal(readmeEv.lineEnd, 6, 'lineEnd must be clamped to actual README totalLines (6)');

    const pyEv = res.evidence.find((e) => e.filePath === 'pyproject.toml');
    assert.ok(pyEv, 'pyproject.toml citation past index 60 must be preserved');
    assert.equal(pyEv.lineStart, 1);
    assert.equal(pyEv.lineEnd, 5);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Overview evidence pipeline: truly zero-evidence overview drops to LOW confidence with unverified limitation', async () => {
  const { session, dir } = await createLargeFlaskRepoSession();
  try {
    const res = await askRepositoryAssistant(session, 'What is the project about?', {
      geminiDeps: makeMockGemini([], () => ({
        text: JSON.stringify({
          answer: 'This project might be a web app.',
          evidence: [
            {
              filePath: 'api/nonexistent_file.py',
              lineStart: 1,
              lineEnd: 3,
              description: 'Invalid path.',
            },
          ],
          filesReferenced: ['api/nonexistent_file.py'],
          confidence: 'medium',
          limitations: [],
          followUpSuggestions: [],
        }),
      })),
    });

    assert.deepEqual(res.evidence, []);
    assert.deepEqual(res.filesReferenced, []);
    assert.equal(res.droppedEvidenceCount, 1);
    assert.equal(res.confidence, 'low', 'zero-evidence overview must not claim medium/high confidence');
    assert.equal(res.conversationContext.internalEvidenceCount, 0);
    assert.equal(res.conversationContext.visibleEvidenceCount, 0);
    assert.ok(
      res.limitations.some((l) => /verified|evidence|source/i.test(l)),
      'limitations must disclose missing verified citations'
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Overview evidence pipeline: deterministic fallback matches live citation rules and real README line bounds', async () => {
  const { session, dir } = await createLargeFlaskRepoSession();
  try {
    const failingGemini = {
      apiKey: '',
      model: 'mock-gemini',
    };

    // Overview fallback keeps visible citations and uses actual README line bounds (1-6, NOT 1-25)
    const overviewFallback = await askRepositoryAssistant(session, 'What is the project about?', {
      geminiDeps: failingGemini,
    });
    assert.equal(overviewFallback.fallbackUsed, true);
    assert.ok(overviewFallback.evidence.length > 0, 'overview fallback must expose visible evidence');
    assert.equal(overviewFallback.conversationContext.visibleEvidenceCount, overviewFallback.evidence.length);
    assert.equal(overviewFallback.conversationContext.internalEvidenceCount, overviewFallback.evidence.length);
    assert.equal(overviewFallback.droppedEvidenceCount, 0);

    const readmeFallbackEv = overviewFallback.evidence.find((e) => e.filePath === 'README.md');
    assert.ok(readmeFallbackEv, 'fallback overview should cite README.md');
    assert.equal(readmeFallbackEv.lineStart, 1);
    assert.equal(readmeFallbackEv.lineEnd, 6, 'fallback README lineEnd must match actual file length (6), not hardcoded 25');

    // Non-code follow-up fallback suppresses visible citations just like live Gemini while tracking internal count
    const followUpFallback = await askRepositoryAssistant(session, 'Can you explain that in simpler terms?', {
      geminiDeps: failingGemini,
    });
    assert.equal(followUpFallback.fallbackUsed, true);
    assert.equal(followUpFallback.conversationContext.queryMode, QUERY_MODES.FOLLOW_UP);
    assert.deepEqual(followUpFallback.evidence, []);
    assert.deepEqual(followUpFallback.filesReferenced, []);
    assert.equal(followUpFallback.conversationContext.visibleEvidenceCount, 0);
    assert.ok(
      followUpFallback.conversationContext.internalEvidenceCount > 0,
      'follow-up fallback must still report internalEvidenceCount'
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Overview evidence pipeline: unsupplied repository file beyond index 60 is rejected by allowlist', async () => {
  const { session, dir } = await createLargeFlaskRepoSession();
  try {
    // Pick a real non-excluded file past index 60 that is NOT a manifest, README, entry point, or excerpt
    const ctx = await retrieveRepositoryContext(session, 'What is the project about?');
    const excerptSet = new Set(ctx.sourceExcerpts.map((e) => e.filePath));
    const promptFileSet = new Set(ctx.repository.files);
    const unsuppliedRealFile = session.discovery.files
      .map((f) => f.relativePath)
      .find(
        (p) =>
          p.startsWith('api/handler_') &&
          !promptFileSet.has(p) &&
          !excerptSet.has(p)
      );
    assert.ok(unsuppliedRealFile, 'fixture must contain at least one unsupplied file past index 60');

    const res = await askRepositoryAssistant(session, 'What is the project about?', {
      geminiDeps: makeMockGemini([], () => ({
        text: JSON.stringify({
          answer: 'Overview mentioning an unsupplied handler file.',
          evidence: [
            { filePath: 'README.md', lineStart: 1, lineEnd: 6, description: 'Valid README.' },
            { filePath: unsuppliedRealFile, lineStart: 1, lineEnd: 2, description: 'Not supplied to model.' },
          ],
          filesReferenced: ['README.md', unsuppliedRealFile],
          confidence: 'medium',
          limitations: [],
          followUpSuggestions: [],
        }),
      })),
    });

    assert.equal(res.evidence.length, 1);
    assert.equal(res.evidence[0].filePath, 'README.md');
    assert.equal(res.droppedEvidenceCount, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
