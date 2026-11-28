import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { SECURITY_POLICY } from "../config/policy.mjs";
import { parseLockedPackages } from "./run-pip-audit.mjs";

export const PIP_AUDIT_VERSION = SECURITY_POLICY.tools.pipAudit;
export const PIP_AUDIT_WHEEL_SHA256 = SECURITY_POLICY.downloadIntegrity.pipAuditWheelSha256;
export const PIP_INDEX_URL = SECURITY_POLICY.downloadIntegrity.pipIndexUrl;
export const PIP_AUDIT_REQUIREMENTS = path.resolve("scripts/security/config/pip-audit-requirements.txt");

export function verifyPipAuditToolchainLock(contents) {
  const packages = parseLockedPackages(contents);
  const versions = new Map(packages.map(({ name, version }) => [name.toLowerCase().replaceAll("_", "-"), version]));
  assert.equal(versions.get("pip-audit"), PIP_AUDIT_VERSION, "the toolchain lock must match the central pip-audit pin");
  assert.equal(versions.get("pip"), SECURITY_POLICY.tools.pip, "the toolchain lock must match the central pip pin");
  const hashes = new Map();
  let currentPackage = null;
  for (const line of contents.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      currentPackage = null;
      continue;
    }
    const requirement = trimmed.match(/^([A-Za-z0-9][A-Za-z0-9_.-]*(?:\[[A-Za-z0-9_,.-]+\])?)\s*==/);
    if (requirement) {
      currentPackage = requirement[1].split("[", 1)[0].toLowerCase().replaceAll("_", "-");
      if (hashes.has(currentPackage)) throw new Error(`The pip-audit lock repeats ${currentPackage}.`);
      hashes.set(currentPackage, []);
    } else if (trimmed.startsWith("--hash=sha256:")) {
      const hashLine = trimmed.replace(/\s*\\$/, "");
      if (!currentPackage || !/^--hash=sha256:[a-f0-9]{64}$/.test(hashLine)) {
        throw new Error("The pip-audit lock contains a malformed or unattached package hash.");
      }
      hashes.get(currentPackage).push(hashLine.slice("--hash=sha256:".length));
    }
  }
  assert.equal(hashes.size, packages.length, "every locked package must have an explicit hash entry");
  for (const [name, packageHashes] of hashes) {
    assert.ok(packageHashes.length > 0, `${name} must have one or more pinned artifact hashes`);
  }
  assert.ok(hashes.get("pip-audit")?.includes(PIP_AUDIT_WHEEL_SHA256),
    "the pip-audit lock must include the wheel hash from the central security policy");
  return packages;
}

export function verifyPipAuditWheel(wheelPath) {
  assert.equal(
    path.basename(wheelPath),
    `pip_audit-${PIP_AUDIT_VERSION}-py3-none-any.whl`,
    "the downloaded file is not the pinned pip-audit wheel"
  );
  const digest = createHash("sha256").update(fs.readFileSync(wheelPath)).digest("hex");
  assert.equal(digest, PIP_AUDIT_WHEEL_SHA256, "the pip-audit wheel SHA-256 does not match PyPI");
  return digest;
}

function run(command, args, options, description) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    ...options
  });
  if (result.error || result.status !== 0) {
    const reason = result.error ? result.error.code ?? "spawn error" : `exit code ${result.status}`;
    throw new Error(`${description} failed (${reason}).`);
  }
  return result;
}

function main() {
  const runnerTemp = process.env.RUNNER_TEMP;
  if (!runnerTemp || !path.isAbsolute(runnerTemp)) {
    throw new Error("RUNNER_TEMP must name an absolute temporary directory.");
  }

  const venvPath = path.join(runnerTemp, "pip-audit-venv");
  const wheelhouse = fs.mkdtempSync(path.join(runnerTemp, "pip-audit-wheelhouse-"));
  const expectedWheel = path.join(wheelhouse, `pip_audit-${PIP_AUDIT_VERSION}-py3-none-any.whl`);
  const lockContents = fs.readFileSync(PIP_AUDIT_REQUIREMENTS, "utf8");
  verifyPipAuditToolchainLock(lockContents);
  if (fs.existsSync(venvPath)) {
    fs.rmSync(wheelhouse, { recursive: true, force: true });
    throw new Error("The isolated pip-audit environment already exists; refusing to reuse it.");
  }

  const environment = {
    ...process.env,
    PIP_DISABLE_PIP_VERSION_CHECK: "1",
    PIP_NO_INPUT: "1",
    PIP_INDEX_URL
  };
  const python = process.env.PYTHON ?? "python";
  run(python, ["-m", "venv", venvPath], { env: environment }, "Creating isolated pip-audit environment");

  const venvPython = process.platform === "win32"
    ? path.join(venvPath, "Scripts", "python.exe")
    : path.join(venvPath, "bin", "python");
  try {
    run(venvPython, [
      "-m", "pip", "download", "--only-binary=:all:", "--no-input", "--require-hashes",
      "--dest", wheelhouse, "--requirement", PIP_AUDIT_REQUIREMENTS
    ], { env: environment }, "Downloading the complete hash-locked pip-audit toolchain from official PyPI");

    verifyPipAuditWheel(expectedWheel);
    run(venvPython, [
      "-m", "pip", "install", "--only-binary=:all:", "--no-input", "--no-index",
      "--find-links", wheelhouse, "--require-hashes", "--requirement", PIP_AUDIT_REQUIREMENTS
    ], { env: environment }, "Installing the verified hash-locked pip-audit toolchain");

    const installed = JSON.parse(run(venvPython, [
      "-c", "import importlib.metadata,json; print(json.dumps({d.metadata['Name'].lower().replace('_','-'):d.version for d in importlib.metadata.distributions() if d.metadata.get('Name')}))"
    ], { env: environment }, "Checking the installed pip-audit toolchain").stdout);
    const expected = Object.fromEntries(verifyPipAuditToolchainLock(lockContents)
      .map(({ name, version }) => [name.toLowerCase().replaceAll("_", "-"), version]));
    assert.deepEqual(installed, expected, "the isolated pip-audit environment must exactly match its hash lock");
    console.log(`Installed hash-locked pip-audit ${PIP_AUDIT_VERSION}; verified official wheel SHA-256 ${PIP_AUDIT_WHEEL_SHA256}.`);
  } finally {
    fs.rmSync(wheelhouse, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    main();
  } catch (error) {
    console.error(`pip-audit installation failed: ${error.message}`);
    process.exitCode = 1;
  }
}
