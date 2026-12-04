import { readdirSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const securityRoot = path.join(repositoryRoot, 'scripts', 'security');
const minimumJavaScriptTests = 25;
const minimumPythonTests = 1;
const ignoredDirectories = new Set(['.git', '__pycache__', 'node_modules', 'target']);

export function discoverSecurityTests(root = securityRoot) {
  const javascript = [];
  const python = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) {
        if (!ignoredDirectories.has(entry.name) && !entry.name.startsWith('.venv')) visit(path.join(directory, entry.name));
        continue;
      }
      if (!entry.isFile()) continue;
      const file = path.join(directory, entry.name);
      if (entry.name.endsWith('.test.mjs')) javascript.push(file);
      if (entry.name.endsWith('.test.py') || entry.name.startsWith('test_') && entry.name.endsWith('.py')) python.push(file);
    }
  };
  visit(root);
  return {
    javascript: javascript.sort(),
    python: python.sort(),
  };
}

function run(command, args, label) {
  const result = spawnSync(command, args, { cwd: repositoryRoot, stdio: 'inherit' });
  if (result.error) throw new Error(`${label} could not start (${result.error.code ?? result.error.message}).`);
  if (result.status !== 0) {
    throw new Error(`${label} exited ${result.status ?? `after signal ${result.signal ?? 'unknown'}`}.`);
  }
}

export function runSecurityRegressionTests({ tests = discoverSecurityTests(), python = process.env.PYTHON ?? 'python' } = {}) {
  if (tests.javascript.length < minimumJavaScriptTests || tests.python.length < minimumPythonTests) {
    throw new Error(`Security test discovery found ${tests.javascript.length} JavaScript and ${tests.python.length} Python files; expected at least ${minimumJavaScriptTests} and ${minimumPythonTests}.`);
  }
  console.log(`Discovered ${tests.javascript.length + tests.python.length} security regression tests (${tests.javascript.length} JavaScript, ${tests.python.length} Python).`);
  run(process.execPath, ['--test', ...tests.javascript], 'JavaScript security regression tests');
  for (const file of tests.python) run(python, [file], `Python security regression test ${path.relative(repositoryRoot, file)}`);
  console.log('All discovered security regression test files completed successfully.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    runSecurityRegressionTests();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
