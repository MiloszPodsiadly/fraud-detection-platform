import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { discoverSecurityTests, runSecurityRegressionTests } from './run-security-regression-tests.mjs';

test('discovers nested JavaScript and Python tests while ignoring dependency and cache directories', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'security-test-discovery-'));
  try {
    mkdirSync(path.join(root, 'evidence'), { recursive: true });
    mkdirSync(path.join(root, 'node_modules', 'dependency'), { recursive: true });
    mkdirSync(path.join(root, '__pycache__'), { recursive: true });
    writeFileSync(path.join(root, 'evidence', 'runtime.test.mjs'), '');
    writeFileSync(path.join(root, 'evidence', 'runtime.test.py'), '');
    writeFileSync(path.join(root, 'evidence', 'test_policy.py'), '');
    writeFileSync(path.join(root, 'evidence', 'helper.py'), '');
    writeFileSync(path.join(root, 'node_modules', 'dependency', 'ignored.test.mjs'), '');
    writeFileSync(path.join(root, '__pycache__', 'ignored.test.py'), '');

    const discovered = discoverSecurityTests(root);
    assert.deepEqual(discovered.javascript.map((file) => path.basename(file)), ['runtime.test.mjs']);
    assert.deepEqual(discovered.python.map((file) => path.basename(file)), ['runtime.test.py', 'test_policy.py']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('refuses an incomplete security test discovery before running any files', () => {
  assert.throws(() => runSecurityRegressionTests({
    tests: { javascript: [], python: [] },
    python: 'unused-python',
  }), /expected at least 25 and 1/);
});
