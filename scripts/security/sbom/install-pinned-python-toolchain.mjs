import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { runBoundedProcess } from '../lib/run-bounded-process.mjs';
import { normalizePackageName, parseLockedPackages } from './run-pip-audit.mjs';

export const PIP_AUDIT_VERSION = SECURITY_POLICY.tools.pipAudit;
export const PIP_AUDIT_WHEEL_SHA256 = SECURITY_POLICY.downloadIntegrity.pipAuditWheelSha256;
export const CYCLONEDX_BOM_VERSION = SECURITY_POLICY.tools.cyclonedxBom;
export const CYCLONEDX_BOM_WHEEL_SHA256 = SECURITY_POLICY.downloadIntegrity.cyclonedxWheelSha256;
export const PIP_INDEX_URL = SECURITY_POLICY.downloadIntegrity.pipIndexUrl;
export const PIP_AUDIT_REQUIREMENTS = path.resolve('scripts/security/config/pip-audit-requirements.txt');
export const CYCLONEDX_BOM_REQUIREMENTS = path.resolve('scripts/security/config/cyclonedx-bom-requirements.txt');
export const PIP_AUDIT_PROCESS_TIMEOUT_MS = 5 * 60 * 1000;
export const PIP_AUDIT_PROCESS_OUTPUT_BYTES = 32 * 1024;
const MAX_DIAGNOSTIC_CHARS = 12 * 1024;

const PROFILES = Object.freeze({
  'pip-audit': {
    requirements: PIP_AUDIT_REQUIREMENTS,
    package: 'pip-audit',
    version: PIP_AUDIT_VERSION,
    wheelName: 'pip_audit-' + PIP_AUDIT_VERSION + '-py3-none-any.whl',
    wheelSha256: PIP_AUDIT_WHEEL_SHA256,
    executable: 'pip-audit',
  },
  'cyclonedx-bom': {
    requirements: CYCLONEDX_BOM_REQUIREMENTS,
    package: 'cyclonedx-bom',
    version: CYCLONEDX_BOM_VERSION,
    wheelName: 'cyclonedx_bom-' + CYCLONEDX_BOM_VERSION + '-py3-none-any.whl',
    wheelSha256: CYCLONEDX_BOM_WHEEL_SHA256,
    executable: 'cyclonedx-py',
  },
});

function readLockHashes(contents) {
  const hashes = new Map();
  let currentPackage = null;
  for (const line of contents.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      currentPackage = null;
      continue;
    }
    const requirement = trimmed.match(/^([A-Za-z0-9][A-Za-z0-9_.-]*(?:\[[A-Za-z0-9_,.-]+\])?)\s*==/);
    if (requirement) {
      currentPackage = normalizePackageName(requirement[1].split('[', 1)[0]);
      if (hashes.has(currentPackage)) throw new Error('The Python toolchain lock repeats ' + currentPackage + '.');
      hashes.set(currentPackage, []);
    } else if (trimmed.startsWith('--hash=sha256:')) {
      const hashLine = trimmed.replace(/\s*\\$/, '');
      if (!currentPackage || !/^--hash=sha256:[a-f0-9]{64}$/.test(hashLine)) {
        throw new Error('The Python toolchain lock contains a malformed or unattached package hash.');
      }
      hashes.get(currentPackage).push(hashLine.slice('--hash=sha256:'.length));
    }
  }
  return hashes;
}

export function verifyPythonToolchainLock(contents, { toolPackage, toolVersion }) {
  const packages = parseLockedPackages(contents);
  const versions = new Map(packages.map(({ name, version }) => [normalizePackageName(name), version]));
  assert.equal(versions.get('pip'), SECURITY_POLICY.tools.pip,
    'the toolchain lock must pin the centrally approved bootstrap pip');
  assert.equal(versions.get(toolPackage), toolVersion,
    'the toolchain lock must match the central ' + toolPackage + ' pin');
  const hashes = readLockHashes(contents);
  assert.equal(hashes.size, packages.length, 'every locked package must have explicit hash entries');
  for (const [name, packageHashes] of hashes) {
    assert.ok(packageHashes.length > 0, name + ' must have one or more pinned artifact hashes');
  }
  return packages;
}

export function verifyPipAuditToolchainLock(contents) {
  const packages = verifyPythonToolchainLock(contents, {
    toolPackage: 'pip-audit',
    toolVersion: PIP_AUDIT_VERSION,
  });
  assert.ok(readLockHashes(contents).get('pip-audit')?.includes(PIP_AUDIT_WHEEL_SHA256),
    'the pip-audit lock must include the wheel hash from the central security policy');
  return packages;
}

export function verifyPipAuditWheel(wheelPath) {
  return verifyLockedWheel(wheelPath, {
    name: 'pip-audit',
    version: PIP_AUDIT_VERSION,
    expectedFilename: 'pip_audit-' + PIP_AUDIT_VERSION + '-py3-none-any.whl',
    expectedSha256: PIP_AUDIT_WHEEL_SHA256,
  });
}

export function verifyLockedWheel(wheelPath, { name, version, expectedFilename, expectedSha256, lockContents }) {
  assert.equal(path.basename(wheelPath), expectedFilename, 'the downloaded file is not the expected pinned wheel');
  const digest = createHash('sha256').update(fs.readFileSync(wheelPath)).digest('hex');
  if (expectedSha256) {
    assert.equal(digest, expectedSha256, 'the wheel SHA-256 does not match the central security policy');
  }
  if (lockContents) {
    const lockPackages = parseLockedPackages(lockContents);
    const locked = lockPackages.find((item) => normalizePackageName(item.name) === normalizePackageName(name));
    assert.ok(locked, 'the lock does not pin ' + name);
    assert.equal(locked.version, version, 'the lock version does not match the expected ' + name + ' version');
    assert.ok(readLockHashes(lockContents).get(normalizePackageName(name))?.includes(digest),
      'the downloaded ' + name + ' wheel hash is absent from its lock');
  }
  return digest;
}

export function verifyPipBootstrap(output) {
  const version = output.match(/(?:^|\s)pip\s+([0-9]+\.[0-9]+(?:\.[0-9]+)?)(?:\s|$)/i)?.[1];
  assert.ok(version, 'the bootstrap interpreter must report its pip version');
  assert.equal(version, SECURITY_POLICY.tools.pip, 'the bootstrap pip must match the central security policy');
  return version;
}

export function verifyPythonRuntime(output) {
  const version = output.match(/(?:^|\s)Python\s+([0-9]+\.[0-9]+\.[0-9]+)(?:\s|$)/)?.[1];
  assert.ok(version, 'the bootstrap interpreter must report its Python version');
  assert.equal(version, SECURITY_POLICY.tools.python, 'the bootstrap Python must match the central security policy');
  return version;
}

export function redactPipDiagnostics(output) {
  return output
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/([?&](?:access_token|api[_-]?key|auth|password|passwd|secret|token)=)[^&\s]*/gi, '$1[REDACTED]')
    .replace(/\b(Bearer|Basic)\s+[^\s]+/gi, '$1 [REDACTED]')
    .replace(/((?:password|passwd|token|secret|authorization|api[_-]?key)\s*[=:]\s*)[^&\s,;]+/gi, '$1[REDACTED]');
}

function boundedDiagnosticTail(value) {
  const redacted = redactPipDiagnostics(value);
  if (redacted.length <= MAX_DIAGNOSTIC_CHARS) return redacted;
  return '[earlier diagnostic output omitted]\n' + redacted.slice(-MAX_DIAGNOSTIC_CHARS);
}

export function formatPipProcessFailure(description, result) {
  const category = result.timedOut
    ? 'timeout after ' + PIP_AUDIT_PROCESS_TIMEOUT_MS + 'ms'
    : result.interrupted
      ? 'interrupted'
      : result.error
        ? 'spawn error ' + (result.error.code ?? 'unknown')
        : 'exit code ' + result.status;
  const sections = [];
  for (const [label, value] of [['stdout', result.stdout], ['stderr', result.stderr]]) {
    const diagnostic = boundedDiagnosticTail(value ?? '');
    if (diagnostic) sections.push('[' + label + ']\n' + diagnostic);
  }
  if (!sections.length) sections.push('[no stdout or stderr was captured]');
  if (result.outputTruncated) sections.unshift('[process output exceeded the bounded capture; only tails are shown]');
  return description + ' failed (' + category + '; status ' + result.status + ').\n' + sections.join('\n');
}

async function run(command, args, env, description) {
  const result = await runBoundedProcess(command, args, {
    env,
    timeoutMs: PIP_AUDIT_PROCESS_TIMEOUT_MS,
    maxOutputBytes: PIP_AUDIT_PROCESS_OUTPUT_BYTES,
  });
  if (result.error || result.status !== 0 || result.timedOut || result.interrupted) {
    throw new Error(formatPipProcessFailure(description, result));
  }
  return result;
}

function normalizedInventory(packages) {
  return Object.fromEntries(packages.map(({ name, version }) => [normalizePackageName(name), version]));
}

export async function installPythonToolchain({
  kind = process.env.PYTHON_TOOLCHAIN_KIND ?? 'pip-audit',
  bootstrapPython = process.env.PIP_BOOTSTRAP_PYTHON ?? process.env.PYTHON ?? 'python',
  runnerTemp = process.env.RUNNER_TEMP,
  targetVenv = process.env.TOOLCHAIN_TARGET_VENV,
} = {}) {
  const profile = PROFILES[kind];
  if (!profile) throw new Error('Unsupported pinned Python toolchain profile.');
  if (!runnerTemp || !path.isAbsolute(runnerTemp)) {
    throw new Error('RUNNER_TEMP must name an absolute temporary directory.');
  }
  const venvPath = kind === 'pip-audit'
    ? path.join(runnerTemp, 'pip-audit-venv')
    : targetVenv;
  if (!venvPath || !path.isAbsolute(venvPath)) {
    throw new Error('TOOLCHAIN_TARGET_VENV must name an absolute virtual environment path.');
  }
  const lockContents = fs.readFileSync(profile.requirements, 'utf8');
  verifyPythonToolchainLock(lockContents, { toolPackage: profile.package, toolVersion: profile.version });
  if (profile.package === 'pip-audit') verifyPipAuditToolchainLock(lockContents);
  if (fs.existsSync(venvPath)) {
    throw new Error('The isolated ' + kind + ' environment already exists; refusing to reuse it.');
  }
  const wheelhouse = fs.mkdtempSync(path.join(runnerTemp, 'python-toolchain-wheelhouse-'));
  const expectedWheel = path.join(wheelhouse, profile.wheelName);

  const environment = {
    ...process.env,
    PIP_DISABLE_PIP_VERSION_CHECK: '1',
    PIP_NO_INPUT: '1',
  };
  const venvPython = process.platform === 'win32'
    ? path.join(venvPath, 'Scripts', 'python.exe')
    : path.join(venvPath, 'bin', 'python');
  const venvExecutable = process.platform === 'win32'
    ? path.join(venvPath, 'Scripts', profile.executable + '.exe')
    : path.join(venvPath, 'bin', profile.executable);
  let environmentCreated = false;
  let installationCompleted = false;
  try {
    environmentCreated = true;
    const pythonResult = await run(bootstrapPython, ['--version'], environment, 'Checking pinned Python');
    const pythonVersion = verifyPythonRuntime(pythonResult.stdout + '\n' + pythonResult.stderr);
    const bootstrap = await run(bootstrapPython, ['-m', 'pip', '--version'], environment, 'Checking bootstrap pip');
    const bootstrapVersion = verifyPipBootstrap(bootstrap.stdout + '\n' + bootstrap.stderr);
    await run(bootstrapPython, ['-m', 'venv', '--without-pip', venvPath], environment, 'Creating isolated ' + kind + ' environment');
    const targetPythonResult = await run(venvPython, ['--version'], environment, 'Checking isolated Python');
    assert.equal(verifyPythonRuntime(targetPythonResult.stdout + '\n' + targetPythonResult.stderr), pythonVersion,
      'the isolated tool environment must use the verified bootstrap interpreter');

    await run(bootstrapPython, [
      '-m', 'pip', '--python', venvPython, '--isolated', 'download', '--disable-pip-version-check',
      '--index-url', PIP_INDEX_URL,
      '--only-binary=:all:', '--no-input', '--require-hashes', '--dest', wheelhouse,
      '--requirement', profile.requirements,
    ], environment, 'Downloading the complete hash-locked ' + kind + ' toolchain from official PyPI');

    verifyLockedWheel(expectedWheel, {
      name: profile.package,
      version: profile.version,
      expectedFilename: profile.wheelName,
      expectedSha256: profile.wheelSha256,
      lockContents,
    });
    const pipWheel = path.join(wheelhouse, 'pip-' + SECURITY_POLICY.tools.pip + '-py3-none-any.whl');
    verifyLockedWheel(pipWheel, {
      name: 'pip',
      version: SECURITY_POLICY.tools.pip,
      expectedFilename: 'pip-' + SECURITY_POLICY.tools.pip + '-py3-none-any.whl',
      lockContents,
    });
    await run(bootstrapPython, [
      '-m', 'pip', '--python', venvPython, '--isolated', 'install', '--disable-pip-version-check', '--only-binary=:all:',
      '--no-input', '--no-index', '--find-links', wheelhouse, '--require-hashes',
      '--requirement', profile.requirements,
    ], environment, 'Installing the verified hash-locked ' + kind + ' toolchain');

    await run(venvPython, ['-m', 'pip', 'check'], environment, 'Checking installed ' + kind + ' dependencies');
    const installedEntries = JSON.parse((await run(venvPython, [
      '-c',
      "import importlib.metadata,json; print(json.dumps([[d.metadata['Name'],d.version] for d in importlib.metadata.distributions() if d.metadata.get('Name')]))",
    ], environment, 'Checking the installed ' + kind + ' package inventory')).stdout);
    const installed = new Map();
    for (const [name, version] of installedEntries) {
      const normalizedName = normalizePackageName(name);
      assert.ok(!installed.has(normalizedName), 'the installed environment repeats normalized package ' + normalizedName);
      installed.set(normalizedName, version);
    }
    assert.deepEqual(Object.fromEntries(installed), normalizedInventory(parseLockedPackages(lockContents)),
      'the isolated ' + kind + ' environment must exactly match its hash lock');
    const toolVersionResult = await run(venvPython, [
      '-c',
      'import importlib.metadata; print(importlib.metadata.version(' + JSON.stringify(profile.package) + '))',
    ], environment, 'Checking the installed ' + kind + ' version');
    assert.equal(toolVersionResult.stdout.trim(), profile.version,
      'the installed ' + kind + ' metadata must match the central security policy');
    if (profile.package === 'pip-audit') {
      const cli = await run(venvExecutable, ['--version'], environment, 'Checking the pip-audit CLI');
      assert.equal(cli.stdout.trim(), 'pip-audit ' + PIP_AUDIT_VERSION,
        'the installed pip-audit CLI must report the centrally approved version');
    } else {
      const cli = await run(venvExecutable, ['--version'], environment, 'Checking the CycloneDX CLI');
      assert.ok([profile.version, 'cyclonedx-py ' + profile.version].includes(cli.stdout.trim()),
        'the installed CycloneDX CLI must report the centrally approved version');
    }
    console.log(
      'Verified Python ' + pythonVersion + ', bootstrap pip ' + bootstrapVersion + ', and the exact hash-locked '
      + kind + ' environment; verified ' + profile.package + ' wheel SHA-256 ' + profile.wheelSha256 + '.',
    );
    installationCompleted = true;
  } finally {
    fs.rmSync(wheelhouse, { recursive: true, force: true });
    if (environmentCreated && !installationCompleted) fs.rmSync(venvPath, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    await installPythonToolchain();
  } catch (error) {
    console.error('Pinned Python toolchain installation failed: ' + error.message);
    process.exitCode = 1;
  }
}
