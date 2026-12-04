import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  PIP_AUDIT_REQUIREMENTS,
  PIP_AUDIT_VERSION,
  PIP_AUDIT_WHEEL_SHA256,
  formatPipProcessFailure,
  redactPipDiagnostics,
  verifyPipAuditToolchainLock,
} from "./install-pinned-pip-audit.mjs";

const lock = fs.readFileSync(PIP_AUDIT_REQUIREMENTS, "utf8");

test("the isolated pip-audit environment has exact pins and hashes for its complete lock", () => {
  const packages = verifyPipAuditToolchainLock(lock);
  assert.ok(packages.length > 10);
  assert.ok(packages.some(({ name, version }) => name === "pip-audit" && version === PIP_AUDIT_VERSION));
  assert.match(lock, new RegExp(`--hash=sha256:${PIP_AUDIT_WHEEL_SHA256}`));
});

test("rejects a wrong official pip-audit wheel hash", () => {
  const wrongHash = "0".repeat(64);
  const tampered = lock.replace(PIP_AUDIT_WHEEL_SHA256, wrongHash);
  assert.throws(() => verifyPipAuditToolchainLock(tampered), /wheel hash from the central security policy/);
});

test("rejects a package whose wheel hash was removed", () => {
  const tampered = lock.replace(/(pip-audit==[^\n]+\\\r?\n)(?:\s+--hash=sha256:[a-f0-9]{64}\r?\n)+/, "$1");
  assert.throws(() => verifyPipAuditToolchainLock(tampered), /must have one or more pinned artifact hashes/);
});

test("bounded installation diagnostics retain both streams and redact credentials", () => {
  const failure = formatPipProcessFailure("Downloading pip-audit toolchain", {
    status: 1,
    stdout: "Looking in indexes: https://reader:secret@packages.example/simple\nstdout-marker",
    stderr: "Authorization: Bearer abc123 token=xyz789\nstderr-marker",
    outputTruncated: true,
  });

  assert.match(failure, /exit code 1; status 1/);
  assert.match(failure, /stdout-marker/);
  assert.match(failure, /stderr-marker/);
  assert.match(failure, /bounded capture/);
  assert.doesNotMatch(failure, /reader|secret|abc123|xyz789/);
});

test("redacts sensitive URL query parameters in pip diagnostics", () => {
  const safe = redactPipDiagnostics("https://pypi.example/simple?token=abc123&project=pip");
  assert.match(safe, /token=\[REDACTED\]/);
  assert.match(safe, /project=pip/);
  assert.doesNotMatch(safe, /abc123/);
});
