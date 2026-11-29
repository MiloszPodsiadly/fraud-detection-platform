import { runMavenCommandWithRetries } from "./resolve-maven-for-trivy.mjs";

const [command, ...args] = process.argv.slice(2);

if (!command) {
  console.error("Usage: node run-maven-command-with-retries.mjs <executable> [arguments...]");
  process.exitCode = 2;
} else {
  const abortController = new AbortController();
  const abort = () => abortController.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);

  runMavenCommandWithRetries(command, args, { signal: abortController.signal }).then((result) => {
    if (result.status !== 0) {
      console.error(result.message);
      process.exitCode = result.status;
      return;
    }
    console.log(`Maven command completed after ${result.attempts} attempt(s).`);
  }).catch((error) => {
    console.error(`Maven command retry wrapper failed unexpectedly (${error.message}).`);
    process.exitCode = 1;
  }).finally(() => {
    process.removeListener("SIGINT", abort);
    process.removeListener("SIGTERM", abort);
  });
}
