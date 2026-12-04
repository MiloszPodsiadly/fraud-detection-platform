import path from "node:path";
import { fileURLToPath } from "node:url";
import { installPythonToolchain } from "./install-pinned-python-toolchain.mjs";

export {
  PIP_AUDIT_PROCESS_OUTPUT_BYTES,
  PIP_AUDIT_PROCESS_TIMEOUT_MS,
  PIP_AUDIT_REQUIREMENTS,
  PIP_AUDIT_VERSION,
  PIP_AUDIT_WHEEL_SHA256,
  formatPipProcessFailure,
  redactPipDiagnostics,
  verifyPipAuditToolchainLock,
  verifyPipAuditWheel,
  verifyPipBootstrap,
} from "./install-pinned-python-toolchain.mjs";

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    await installPythonToolchain({ kind: "pip-audit" });
  } catch (error) {
    console.error(`pip-audit installation failed: ${error.message}`);
    process.exitCode = 1;
  }
}
