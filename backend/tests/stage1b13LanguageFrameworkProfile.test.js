import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discoverRepositoryFiles } from '../src/services/fileDiscoveryService.js';
import { buildRepositoryProfile } from '../src/services/repositoryProfileService.js';
import { analyzeRepositorySession } from '../src/services/repositoryGraphService.js';

async function makeRepo(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'repomind-1b13-'));
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(root, name);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content, 'utf8');
  }
  const discovery = await discoverRepositoryFiles(root);
  const session = { id: 'stage-1b13', name: 'fixture', source: 'test', tempDir: root, discovery };
  return { root, session };
}

async function profileOf(files) {
  const fixture = await makeRepo(files);
  try { return await buildRepositoryProfile(fixture.session); }
  finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
}

test('Stage 1B.13: unsupported Java is inventoried and remains outside AST support', async () => {
  const fixture = await makeRepo({
    'src/App.java': 'class App { public static void main(String[] args) {} }',
    'index.html': '<main>Clinic</main>',
  });
  try {
    const profile = await buildRepositoryProfile(fixture.session);
    assert.equal(profile.primaryLanguage, 'java');
    assert.deepEqual(profile.detectedLanguages, [{ name: 'java', fileCount: 1 }]);
    assert.ok(!profile.supportedLanguages.includes('java'));
    assert.deepEqual(profile.analyzedLanguages, []);
    assert.ok(profile.excludedLanguages.some((item) => item.name === 'java' && item.reasons.some((reason) => reason.reason === 'unsupported_ast_language')));
    const analyzed = await analyzeRepositorySession(fixture.session);
    assert.equal(analyzed.summary.analyzedFiles, 0);
    assert.equal(analyzed.profile.primaryLanguage, 'java');
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.13: FastAPI dependency evidence is detected from requirements.txt', async () => {
  const profile = await profileOf({
    'requirements.txt': 'fastapi[standard]>=0.115\nuvicorn[standard]>=0.30 # server\n',
    'main.py': 'from fastapi import FastAPI\napp = FastAPI()\n',
  });
  const fastapi = profile.frameworks.find((item) => item.name === 'FastAPI');
  assert.ok(fastapi);
  assert.ok(fastapi.evidence.some((item) => item.type === 'dependency' && item.path === 'requirements.txt'));
  assert.equal(fastapi.confidence, 'high');
});

test('Stage 1B.13: FastAPI dependency evidence is detected from pyproject.toml', async () => {
  const profile = await profileOf({
    'pyproject.toml': '[project]\nname = "tiny-api"\ndependencies = ["fastapi>=0.115"]\n',
    'main.py': 'from fastapi import FastAPI\napp = FastAPI()\n',
  });
  assert.ok(profile.frameworks.some((item) => item.name === 'FastAPI' && item.evidence.some((e) => e.type === 'dependency')));
});

test('Stage 1B.13: TypeScript React repository reports TypeScript and React evidence', async () => {
  const profile = await profileOf({
    'package.json': '{"dependencies":{"react":"^19.0.0"}}',
    'src/App.tsx': "import React from 'react'; export default function App(){ return <main />; }",
  });
  assert.equal(profile.primaryLanguage, 'typescript');
  assert.ok(profile.detectedLanguages.some((item) => item.name === 'typescript'));
  assert.ok(profile.frameworks.some((item) => item.name === 'React' && item.evidence.some((e) => e.type === 'dependency')));
});

test('Stage 1B.13: mixed Python and TypeScript repository keeps inventory and analyzed languages distinct', async () => {
  const fixture = await makeRepo({
    'requirements.txt': 'fastapi>=0.110\n',
    'api/main.py': 'from fastapi import FastAPI\napp = FastAPI()\n',
    'web/App.tsx': "export const App = () => <div />;",
  });
  try {
    const analyzed = await analyzeRepositorySession(fixture.session);
    assert.deepEqual(new Set(analyzed.profile.detectedLanguages.map((item) => item.name)), new Set(['python', 'typescript']));
    assert.deepEqual(new Set(analyzed.profile.analyzedLanguages.map((item) => item.name)), new Set(['python', 'typescript']));
    assert.deepEqual(new Set(analyzed.profile.supportedLanguages), new Set(['javascript', 'typescript', 'python']));
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
});

test('Stage 1B.13: documentation and generated files do not dominate primary language', async () => {
  const profile = await profileOf({
    'README.md': '# Project\n'.repeat(30),
    'docs/guide.md': '# Guide\n'.repeat(30),
    'src/app.generated.ts': 'export const generated = true;',
    'src/real.py': 'def run():\n    return True\n',
  });
  assert.equal(profile.primaryLanguage, 'python');
  assert.ok(profile.excludedLanguages.some((item) => item.name === 'typescript' && item.reasons.some((reason) => reason.reason === 'generated_file')));
  assert.ok(!profile.detectedLanguages.some((item) => item.name === 'markdown'));
});

test('Stage 1B.13: README-only framework mentions do not create framework detections', async () => {
  const profile = await profileOf({
    'README.md': 'This example compares FastAPI, Django, Flask, React, Next.js, and Express.',
    'src/main.py': 'def main():\n    return "plain Python"\n',
  });
  assert.deepEqual(profile.frameworks, []);
});
