import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const bootstrap = path.join(repositoryRoot, "scripts", "bootstrap-local-fixtures.sh");
const bashExecutable = findBash();

test("ordinary fixture provisioning is repeatable and parallel-safe", async (context) => {
  if (!bashExecutable) {
    context.skip("Bash is unavailable");
    return;
  }
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "local-startup-"));
  const environment = {
    ...process.env,
    LOCAL_IDENTITY_FIXTURE_ROOT: shellPath(path.join(temporary, "identity")),
    LOCAL_GENERATED_FIXTURE_ROOT: shellPath(path.join(temporary, "generated"))
  };
  try {
    const artifactRootMarker = path.join(temporary, "generated", "model-shadow-performance", ".artifact-root-ready.labels");
    if (process.platform !== "win32") {
      fs.mkdirSync(path.dirname(artifactRootMarker), { recursive: true });
      fs.writeFileSync(artifactRootMarker, "malformed=true\n", { mode: 0o400 });
    }
    runBootstrap("--force", environment);
    if (process.platform !== "win32") {
      assert.equal(fs.readFileSync(artifactRootMarker, "utf8"), "com.frauddetection.artifact-root-ready=true\n");
    }
    const before = fixtureFingerprint(temporary);
    const identityRoot = path.join(temporary, "identity", "service-identity");
    const originalIdentity = fixtureFingerprint(identityRoot);
    runBootstrap("--ensure", environment);
    assert.equal(fixtureFingerprint(temporary), before);

    await Promise.all([
      runBootstrapAsync("--ensure", environment),
      runBootstrapAsync("--ensure", environment)
    ]);
    assert.equal(fixtureFingerprint(temporary), before);

    const evaluationManifest = path.join(
      temporary,
      "generated",
      "platform-recommendation-evaluation-card",
      "manifest.json"
    );
    fs.writeFileSync(evaluationManifest, "invalid\n", "utf8");
    runBootstrap("--ensure", environment);
    assert.equal(fixtureFingerprint(identityRoot), originalIdentity);

    const evaluationRoot = path.dirname(evaluationManifest);
    const evaluationCard = path.join(evaluationRoot, "platform_recommendation_evaluation_card.json");
    const invalidCard = JSON.parse(fs.readFileSync(evaluationCard, "utf8"));
    invalidCard.runtimeDecisionAuthority = "AUTOMATIC";
    fs.writeFileSync(evaluationCard, `${JSON.stringify(invalidCard, null, 2)}\n`, "utf8");
    refreshManifestEntry(evaluationManifest, evaluationCard);
    const evaluationRepair = runBootstrap("--ensure", environment);
    assert.match(evaluationRepair.stdout, /Existing local identity fixtures are valid/);
    assert.equal(fixtureFingerprint(identityRoot), originalIdentity);
    assert.equal(
      JSON.parse(fs.readFileSync(evaluationCard, "utf8")).runtimeDecisionAuthority,
      "NONE"
    );

    fs.writeFileSync(evaluationCard, `${" ".repeat(262_145)}\n`, "utf8");
    refreshManifestEntry(evaluationManifest, evaluationCard);
    runBootstrap("--ensure", environment);
    assert.equal(fixtureFingerprint(identityRoot), originalIdentity);

    const certificate = path.join(
      temporary,
      "identity",
      "service-identity",
      "mtls",
      "alert-service.pem"
    );
    fs.chmodSync(certificate, 0o644);
    fs.writeFileSync(certificate, "invalid\n", "utf8");
    runBootstrap("--ensure", environment);
    assert.notEqual(fixtureFingerprint(identityRoot), originalIdentity);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});

test("fixture bootstrap rejects a symlinked exact-model root before external mutation", (context) => {
  if (!bashExecutable || process.platform === "win32") {
    context.skip("Linux Bash symlink contract is unavailable");
    return;
  }
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "local-startup-symlink-"));
  try {
    const identityRoot = path.join(temporary, "identity");
    const generatedRoot = path.join(temporary, "generated");
    const external = path.join(temporary, "external");
    fs.mkdirSync(identityRoot, { recursive: true });
    fs.mkdirSync(generatedRoot, { recursive: true });
    fs.mkdirSync(external, { mode: 0o711 });
    fs.writeFileSync(path.join(identityRoot, "unchanged"), "identity\n", "utf8");
    fs.writeFileSync(path.join(external, "unchanged"), "external\n", "utf8");
    fs.symlinkSync(external, path.join(generatedRoot, "model-shadow-performance"), "dir");
    const identityBefore = fixtureFingerprint(identityRoot);
    const externalBefore = fixtureFingerprint(external);
    const externalMode = fs.statSync(external).mode;

    const result = spawnSync(bashExecutable, [bootstrap, "--ensure"], {
      cwd: repositoryRoot,
      env: {
        ...process.env,
        LOCAL_IDENTITY_FIXTURE_ROOT: identityRoot,
        LOCAL_GENERATED_FIXTURE_ROOT: generatedRoot
      },
      encoding: "utf8"
    });

    assert.notEqual(result.status, 0, "symlinked exact-model root unexpectedly passed");
    assert.equal(fixtureFingerprint(identityRoot), identityBefore);
    assert.equal(fixtureFingerprint(external), externalBefore);
    assert.equal(fs.statSync(external).mode, externalMode);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});

test("Make targets share one project identity and keep down non-destructive", (context) => {
  const make = spawnSync("make", ["--version"], { encoding: "utf8" });
  if (make.error?.code === "ENOENT") {
    context.skip("GNU Make is unavailable");
    return;
  }
  assert.equal(make.status, 0, make.stderr);

  const makefile = fs.readFileSync(path.join(repositoryRoot, "Makefile"), "utf8");
  assert.match(makefile, /^COMPOSE_PROJECT_NAME \?= fraud-detection-platform$/m);
  assert.match(makefile, /^local-runtime-fixtures:\r?\n\tbash scripts\/bootstrap-local-fixtures\.sh --ensure\r?\n\tnode scripts\/bootstrap-local-model-promotion-keys\.mjs --ensure\r?\n\tnode scripts\/bootstrap-local-audit-trust-key\.mjs --ensure$/m);
  assert.match(makefile, /^regenerate-local-runtime-fixtures:\r?\n\tbash scripts\/bootstrap-local-fixtures\.sh --force$/m);
  assert.doesNotMatch(makeTarget(makefile, "app-down"), /\b-v\b|--volumes/);
  assert.match(makefile, /^LOCAL_BUILD = bash scripts\/with-local-buildkit\.sh$/m);
  for (const target of ["app-up", "app-up-exact-model-shadow", "app-up-shadow-performance-generated"]) {
    assert.match(makeTarget(makefile, target), /\$\(LOCAL_BUILD\) \$\([A-Z_]+\) up --build -d/);
  }

  for (const target of ["up", "up-exact-model-shadow", "ps", "down", "check-compose", "check-compose-exact-model-shadow"]) {
    const dryRun = spawnSync("make", ["-n", target], {
      cwd: repositoryRoot,
      encoding: "utf8"
    });
    assert.equal(dryRun.status, 0, `${target}: ${dryRun.stderr || dryRun.stdout}`);
    if (["up", "up-exact-model-shadow", "ps", "down", "check-compose", "check-compose-exact-model-shadow"].includes(target)) {
      assert.match(dryRun.stdout, /--project-name fraud-detection-platform/);
    }
  }
});

test("the local BuildKit launcher verifies the running worker before executing Compose", (context) => {
  if (!bashExecutable) {
    context.skip("Bash is unavailable");
    return;
  }
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "local-buildkit-"));
  try {
    const manifest = `sha256:${"a".repeat(64)}`;
    const config = `sha256:${"b".repeat(64)}`;
    const builder = "fdp-buildkit-aaaaaaaaaaaa";
    const ref = `127.0.0.1:1/fdp-local/buildkit:fdp-${"a".repeat(64)}`;
    const trace = path.join(temporary, "trace");
    fs.writeFileSync(path.join(temporary, "node"), `#!/usr/bin/env bash
printf 'select %s\\n' "$#" >> "$TRACE"
printf '%s %s %s fdp-local/buildkit:test\\n' "$MANIFEST" "$CONFIG" "$MANIFEST"
`, { mode: 0o755 });
    fs.writeFileSync(path.join(temporary, "docker"), `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$TRACE"
docker_context=${"$"}{CONTEXT:-desktop-linux}
docker_host=${"$"}{CONTEXT_HOST:-npipe:////./pipe/dockerDesktopLinuxEngine}
case "$1/$2" in
  version/--format) echo "${"$"}{PLATFORM:-linux/amd64}" ;;
  context/show) echo "$docker_context" ;;
  context/inspect) printf '%s|%s|%s\\n' "$docker_context" "$docker_host" "${"$"}{CONTEXT_TLS:-false}" ;;
  image/inspect)
    printf '%s linux/amd64\\n' "${"$"}{IMAGE_ID:-$MANIFEST}"
    ;;
  image/tag) ;;
  buildx/create)
    if [[ "$SCENARIO" == concurrent ]]; then touch "$TRACE.created"; exit 1; fi
    touch "$TRACE.created"
    ;;
  buildx/inspect)
    if [[ "${"$"}{4:-}" == --bootstrap && "$SCENARIO" == bootstrap-error ]]; then exit 63; fi
    if [[ "$SCENARIO" =~ ^(concurrent|create)$ && ! -f "$TRACE.created" ]]; then exit 1; fi
    printf 'Name:          %s\\nDriver:        %s\\nLast Activity: 2026-12-02 21:57:19 +0000 UTC\\n\\n' "$EXPECTED_BUILDER" "${"$"}{DRIVER:-docker-container}"
    [[ "$SCENARIO" == malformed-inspect ]] || printf 'Nodes:\\n'
    printf 'Name:                  %s\\nEndpoint:              %s\\n' "${"$"}{NODE_NAME:-${"$"}{EXPECTED_BUILDER}0}" "${"$"}{ENDPOINT:-$docker_context}"
    if [[ -n ${"$"}{DRIVER_OPTIONS:-} ]]; then
      printf 'Driver Options:        %s\\n' "$DRIVER_OPTIONS"
    else
      printf 'Driver Options:        image="%s"\\n' "$IMAGE_REF"
    fi
    printf 'Status:                inactive\\n'
    if [[ "$SCENARIO" == extra-node ]]; then
      printf '\\nName: %s1\\nEndpoint: %s\\nDriver Options: image="%s"\\n' "$EXPECTED_BUILDER" "$docker_context" "$IMAGE_REF"
    fi
    ;;
  container/inspect)
    case "$4" in
      *State.Running*) printf '%s true %s\\n' "${"$"}{RUNNING_ID:-$MANIFEST}" "$IMAGE_REF" ;;
      *Config.User*) printf '%s\\n' "${"$"}{CONTAINER_USER:-1000:1000}" ;;
      *) printf '%s %s\\n' "${"$"}{EXISTING_ID:-$MANIFEST}" "$IMAGE_REF" ;;
    esac
    ;;
  exec/*)
    if [[ "$3" == id ]]; then printf '%s\\n' "${"$"}{EXEC_USER:-1000}"; else
      printf ' buildkit.worker.executor: oci\\n buildkit.worker.network: %s\\n buildkit.worker.oci.process-mode: %s\\n' "${"$"}{NETWORK:-cni}" "${"$"}{PROCESS_MODE:-sandbox}"
    fi
    ;;
  compose/*)
    [[ "$BUILDX_BUILDER" == "$EXPECTED_BUILDER" ]]
    if [[ "$*" == *"build --builder "* ]]; then exit "${"$"}{BUILD_EXIT:-0}"; fi
    exit "${"$"}{CHILD_EXIT:-0}"
    ;;
  *) echo "Unexpected Docker command: $1/$2" >&2; exit 1 ;;
esac
`, { mode: 0o755 });

    for (const [scenario, overrides, status, message] of [
      ["reuse", {}, 0, /FDP BuildKit/],
      ["create", {}, 0, /FDP BuildKit/],
      ["concurrent", {}, 0, /FDP BuildKit/],
      ["linux-default-socket", { CONTEXT: "default", CONTEXT_HOST: "unix:///var/run/docker.sock",
        ENDPOINT: "unix:///var/run/docker.sock" }, 0, /FDP BuildKit/],
      ["explicit-host", { CONTEXT: "default", CONTEXT_HOST: "unix:///run/user/1000/docker.sock",
        ENDPOINT: "unix:///run/user/1000/docker.sock", DOCKER_HOST: "unix:///run/user/1000/docker.sock" }, 0, /FDP BuildKit/],
      ["context-over-host", { DOCKER_CONTEXT: "desktop-linux", DOCKER_HOST: "unix:///var/run/docker.sock" }, 0, /FDP BuildKit/],
      ["incorrect-architecture", { PLATFORM: "linux/arm64" }, 1, /Linux\/amd64/],
      ["incorrect-image", { IMAGE_ID: config }, 1, /local image does not match/i],
      ["incorrect-context", { ENDPOINT: "other-context" }, 1, /Unexpected Buildx endpoint/],
      ["incorrect-socket", { ENDPOINT: "npipe:////./pipe/otherEngine" }, 1, /Unexpected Buildx endpoint/],
      ["incorrect-host", { DOCKER_HOST: "unix:///var/run/other.sock" }, 1, /DOCKER_HOST does not match/],
      ["incorrect-context-override", { DOCKER_CONTEXT: "other-context" }, 1, /did not select DOCKER_CONTEXT/],
      ["unsupported-context", { CONTEXT_HOST: "tcp://example.test:2376" }, 1, /must identify a local/],
      ["ambiguous-context", { CONTEXT_TLS: "true" }, 1, /with verified metadata/],
      ["incorrect-driver", { DRIVER: "docker" }, 1, /Unexpected Buildx driver/],
      ["incorrect-node", { NODE_NAME: "unreviewed0" }, 1, /Unexpected Buildx node/],
      ["incorrect-node-image", { DRIVER_OPTIONS: 'image="other:latest"' }, 1, /Unexpected Buildx image option/],
      ["lookalike-image", { DRIVER_OPTIONS: `image="${ref}-other"` }, 1, /Unexpected Buildx image option/],
      ["lookalike-option", { DRIVER_OPTIONS: `notimage="${ref}"` }, 1, /exactly one complete quoted image option/],
      ["duplicate-option", { DRIVER_OPTIONS: `image="${ref}" image="other:latest"` }, 1, /exactly one complete quoted image option/],
      ["malformed-inspect", {}, 1, /exactly one builder, one node/],
      ["extra-node", {}, 1, /exactly one builder, one node/],
      ["incorrect-existing-image", { EXISTING_ID: config }, 1, /existing builder container/i],
      ["incorrect-running-image", { RUNNING_ID: config }, 1, /running builder image/i],
      ["incorrect-container-user", { CONTAINER_USER: "root" }, 1, /reviewed rootless user/i],
      ["incorrect-exec-user", { EXEC_USER: "0" }, 1, /reviewed rootless user/i],
      ["incorrect-network", { NETWORK: "host" }, 1, /OCI worker with CNI/i],
      ["incorrect-process-mode", { PROCESS_MODE: "no-sandbox" }, 1, /OCI process sandbox/i],
      ["bootstrap-error", {}, 63, null],
      ["build-error", { BUILD_EXIT: "42" }, 42, /FDP BuildKit/],
      ["propagate-exit", { CHILD_EXIT: "37" }, 37, /FDP BuildKit/],
    ]) {
      fs.writeFileSync(trace, "");
      fs.rmSync(trace + ".created", { force: true });
      const result = spawnSync(bashExecutable, ["scripts/with-local-buildkit.sh", "docker", "compose", "-f", "example.yml", "up", "--build", "-d"], {
        cwd: repositoryRoot,
        env: {
          ...process.env,
          PATH: temporary + path.delimiter + process.env.PATH,
          DOCKER_CONTEXT: "",
          DOCKER_HOST: "",
          FDP_BUILDKIT_ARTIFACT_DIRECTORY: "",
          TRACE: shellPath(trace),
          SCENARIO: scenario,
          MANIFEST: manifest,
          CONFIG: config,
          EXPECTED_BUILDER: builder,
          IMAGE_REF: ref,
          ...overrides,
        },
        encoding: "utf8",
      });
      assert.equal(result.status, status, scenario + ": " + result.stderr);
      if (message) assert.match(result.stderr, message, scenario);
      assert.doesNotMatch(result.stderr, /Unexpected Docker command/);
      const commands = fs.readFileSync(trace, "utf8");
      if (status === 0 || scenario === "propagate-exit") {
        assert.match(commands, /exec .* buildctl debug workers --verbose\ncompose -f example\.yml build --builder fdp-buildkit-aaaaaaaaaaaa\ncompose -f example\.yml up --no-build -d\n/);
      } else {
        assert.doesNotMatch(commands, /compose .* up /);
        if (scenario !== "build-error") assert.doesNotMatch(commands, /compose /);
        if (message?.source.startsWith("Unexpected Buildx") || ["malformed-inspect", "extra-node", "duplicate-option", "lookalike-option"].includes(scenario)) {
          assert.doesNotMatch(commands, /--bootstrap/);
        }
      }
      if (scenario === "create" || scenario === "concurrent") assert.match(commands, /buildx create --name/);
      if (scenario === "reuse") assert.doesNotMatch(commands, /buildx create --name/);
    }
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});

test("a downloaded BuildKit archive with a mismatched SHA-256 is rejected before Docker load", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "buildkit-archive-"));
  const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  try {
    const workflow = { runId: "123", runAttempt: "2", testedGitSha: "c".repeat(40) };
    const manifest = `sha256:${"a".repeat(64)}`;
    const receipt = path.join(directory, "producer-evidence.json");
    fs.writeFileSync(path.join(directory, "image.oci.tar"), "tampered archive");
    fs.writeFileSync(receipt, JSON.stringify({
      workflow,
      sourceLockSha256: sha256(path.join(repositoryRoot, "scripts/security/toolchain/buildkit-sources.lock.json")),
      dockerfileSha256: sha256(path.join(repositoryRoot, "deployment/Dockerfile.buildkit")),
      imageIdDigest: manifest,
      buildxManifestDigest: manifest,
      archiveSha256: "0".repeat(64),
    }));
    const result = spawnSync(process.execPath, ["scripts/security/toolchain/build-hardened-buildkit.mjs", "select", directory], {
      cwd: repositoryRoot,
      env: {
        ...process.env,
        GITHUB_RUN_ID: workflow.runId,
        FDP_BUILDKIT_PRODUCER_ATTEMPT: workflow.runAttempt,
        FDP_BUILDKIT_TESTED_SHA: workflow.testedGitSha,
        FDP_BUILDKIT_EVIDENCE_SHA256: sha256(receipt),
      },
      encoding: "utf8",
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /archive SHA-256 does not match/i);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function runBootstrap(mode, environment) {
  const result = spawnSync(bashExecutable, [bootstrap, mode], {
    cwd: repositoryRoot,
    env: environment,
    encoding: "utf8"
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result;
}

function runBootstrapAsync(mode, environment) {
  return new Promise((resolve, reject) => {
    const child = spawn(bashExecutable, [bootstrap, mode], {
      cwd: repositoryRoot,
      env: environment,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error(output)));
  });
}

function fixtureFingerprint(root) {
  const hash = crypto.createHash("sha256");
  for (const file of walk(root).sort()) {
    hash.update(path.relative(root, file).replaceAll("\\", "/"));
    hash.update(fs.readFileSync(file));
  }
  return hash.digest("hex");
}

function refreshManifestEntry(manifestPath, artifactPath) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const bytes = fs.readFileSync(artifactPath);
  const entry = manifest.files.find(({ name }) => name === path.basename(artifactPath));
  assert.ok(entry, `missing manifest entry for ${path.basename(artifactPath)}`);
  entry.sizeBytes = bytes.length;
  entry.sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

function walk(root) {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const candidate = path.join(root, entry.name);
    return entry.isDirectory() ? walk(candidate) : [candidate];
  });
}

function makeTarget(makefile, target) {
  const match = makefile.match(new RegExp(`^${target}:.*(?:\\r?\\n\\t.*)*`, "m"));
  assert.ok(match, `missing Make target ${target}`);
  return match[0];
}

function findBash() {
  if (process.platform !== "win32") return "bash";
  const candidates = [
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, "Git", "bin", "bash.exe"),
    process.env["ProgramFiles(x86)"] && path.join(process.env["ProgramFiles(x86)"], "Git", "bin", "bash.exe"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs", "Git", "bin", "bash.exe")
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate));
}

function shellPath(value) {
  if (process.platform !== "win32") return value;
  return value.replace(/^([A-Za-z]):\\/, (_, drive) => `/${drive.toLowerCase()}/`).replaceAll("\\", "/");
}
