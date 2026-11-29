import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  CYCLONEDX_BOM_REQUIREMENTS,
  CYCLONEDX_BOM_VERSION,
  CYCLONEDX_BOM_WHEEL_SHA256,
  PIP_AUDIT_VERSION,
  verifyLockedWheel,
  verifyPipBootstrap,
  verifyPythonRuntime,
  verifyPythonToolchainLock,
} from './install-pinned-python-toolchain.mjs';
import { SECURITY_POLICY } from '../config/policy.mjs';

const cyclonedxLock = fs.readFileSync(CYCLONEDX_BOM_REQUIREMENTS, 'utf8');

test('the CycloneDX tool environment pins the approved Python, pip, generator, and complete hash lock', () => {
  const packages = verifyPythonToolchainLock(cyclonedxLock, {
    toolPackage: 'cyclonedx-bom',
    toolVersion: CYCLONEDX_BOM_VERSION,
  });
  assert.ok(packages.length > 10);
  assert.ok(packages.some(({ name, version }) => name === 'pip' && version === SECURITY_POLICY.tools.pip));
  assert.ok(packages.some(({ name, version }) => name === 'cyclonedx-bom' && version === CYCLONEDX_BOM_VERSION));
  assert.match(cyclonedxLock, new RegExp('--hash=sha256:' + CYCLONEDX_BOM_WHEEL_SHA256));
});

test('rejects CycloneDX locks with an unapproved generator, bootstrap pip, or missing package hashes', () => {
  const wrongGenerator = cyclonedxLock.replace(
    'cyclonedx-bom==' + CYCLONEDX_BOM_VERSION,
    'cyclonedx-bom==0.0.1',
  );
  assert.throws(() => verifyPythonToolchainLock(wrongGenerator, {
    toolPackage: 'cyclonedx-bom',
    toolVersion: CYCLONEDX_BOM_VERSION,
  }), /central cyclonedx-bom pin/);

  const wrongPip = cyclonedxLock.replace('pip==' + SECURITY_POLICY.tools.pip, 'pip==0.0.1');
  assert.throws(() => verifyPythonToolchainLock(wrongPip, {
    toolPackage: 'cyclonedx-bom',
    toolVersion: CYCLONEDX_BOM_VERSION,
  }), /centrally approved bootstrap pip/);

  const noGeneratorHash = cyclonedxLock.split(/\r?\n/)
    .filter((line) => !line.includes('--hash=sha256:' + CYCLONEDX_BOM_WHEEL_SHA256))
    .join('\n');
  assert.throws(() => verifyPythonToolchainLock(noGeneratorHash, {
    toolPackage: 'cyclonedx-bom',
    toolVersion: CYCLONEDX_BOM_VERSION,
  }), /must have one or more pinned artifact hashes/);
});

test('verifies a wheel filename, exact locked version, and actual SHA-256 bytes', () => {
  const bytes = Buffer.from('test wheel bytes');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const filename = 'example_tool-1.2.3-py3-none-any.whl';
  const lockContents = [
    'example-tool==1.2.3 \\',
    '    --hash=sha256:' + sha256,
    '',
  ].join('\n');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fdp157-pinned-wheel-'));
  const wheelPath = path.join(directory, filename);
  try {
    fs.writeFileSync(wheelPath, bytes);
    assert.equal(verifyLockedWheel(wheelPath, {
      name: 'example-tool',
      version: '1.2.3',
      expectedFilename: filename,
      expectedSha256: sha256,
      lockContents,
    }), sha256);
    fs.writeFileSync(wheelPath, Buffer.from('changed wheel bytes'));
    assert.throws(() => verifyLockedWheel(wheelPath, {
      name: 'example-tool',
      version: '1.2.3',
      expectedFilename: filename,
      expectedSha256: sha256,
      lockContents,
    }), /SHA-256 does not match/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('checks the exact pinned Python and bootstrap pip versions', () => {
  assert.equal(verifyPythonRuntime('Python 3.12.16\n'), SECURITY_POLICY.tools.python);
  assert.equal(verifyPipBootstrap('pip ' + SECURITY_POLICY.tools.pip + ' from /tmp/pip'), SECURITY_POLICY.tools.pip);
  assert.throws(() => verifyPythonRuntime('Python 3.14.0\n'), /central security policy/);
  assert.throws(() => verifyPipBootstrap('pip 1.0 from /tmp/pip'), /central security policy/);
  assert.equal(PIP_AUDIT_VERSION, SECURITY_POLICY.tools.pipAudit);
});
