import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateNpmAuditReport, validateNpmAuditExit } from './npm-audit-evidence.mjs';

const lock = {
  packages: {
    '': { name: 'application' },
    'node_modules/alpha': { version: '1.2.3' },
    'node_modules/beta': { version: '4.5.6' },
  },
};

function report(withFindings = false) {
  const findings = {};
  const vulnerabilities = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 };
  if (withFindings) {
    for (const [name, severity, source] of [['alpha', 'high', 10], ['beta', 'critical', 20]]) {
      findings[name] = {
        name, severity, range: '*', nodes: [`node_modules/${name}`],
        via: [{ source, severity, url: `https://example.test/advisory/${source}` }],
      };
      vulnerabilities[severity] += 1;
      vulnerabilities.total += 1;
    }
  }
  return { auditReportVersion: 2, vulnerabilities: findings, metadata: { vulnerabilities, dependencies: { total: 2 } } };
}

for (const enforcementMode of ['report-only', 'enforce']) {
  test(`npm preserves HIGH and CRITICAL advisory evidence in ${enforcementMode}`, () => {
    assert.equal(evaluateNpmAuditReport(report(), lock, { enforcementMode }).vulnerabilityStatus, 'CLEAN');
    const raw = report(true);
    const original = structuredClone(raw);
    const outcome = evaluateNpmAuditReport(raw, lock, { enforcementMode });
    assert.equal(outcome.executionDecision, 'PASS');
    assert.equal(outcome.vulnerabilityStatus, 'FINDINGS_PRESENT');
    assert.equal(outcome.policyDecision, enforcementMode === 'enforce' ? 'FAIL' : 'PASS');
    assert.equal(outcome.thresholdCount, 2);
    assert.deepEqual(outcome.vulnerabilities, original.metadata.vulnerabilities);
    assert.deepEqual(raw, original);
  });

  test(`npm rejects errored, incomplete or forged audit reports in ${enforcementMode}`, () => {
    for (const mutate of [
      (raw) => { raw.error = { code: 'EAUDIT' }; },
      (raw) => { raw.metadata.dependencies.total -= 1; },
      (raw) => { raw.metadata.vulnerabilities.high = 0; },
      (raw) => { raw.vulnerabilities.alpha.nodes = ['node_modules/outside-lock']; },
    ]) {
      const raw = report(true);
      mutate(raw);
      assert.throws(() => evaluateNpmAuditReport(raw, lock, { enforcementMode }), /npm audit report/);
    }
    assert.throws(() => evaluateNpmAuditReport(null, lock, { enforcementMode }), /malformed/);
  });
}

test('npm recognizes only finding-consistent audit exits', () => {
  assert.doesNotThrow(() => validateNpmAuditExit({ status: 0 }, 0));
  assert.doesNotThrow(() => validateNpmAuditExit({ status: 1 }, 2));
  for (const [result, count] of [
    [{ status: 0 }, 2], [{ status: 1 }, 0], [{ status: 2 }, 2],
    [{ status: 1, signal: 'SIGTERM' }, 2], [{ status: 1, error: { code: 'ETIMEDOUT' } }, 2],
  ]) {
    assert.throws(() => validateNpmAuditExit(result, count), /expected exit status/);
  }
});
