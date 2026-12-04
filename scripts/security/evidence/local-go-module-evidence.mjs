import { readFileSync } from 'node:fs';
import { parsePackageUrl } from './package-url.mjs';
import { RYUK_BINARY_PATH } from './ryuk-go-scan.mjs';

const digest = /^[a-f0-9]{64}$/;
export const ryukBuildInfoLock = JSON.parse(readFileSync(new URL('../config/ryuk-build-info.lock.json', import.meta.url), 'utf8'));
const reviewedModules = new Map([
  ['grafana', { main: 'github.com/grafana/grafana', paths: ['/usr/share/grafana/bin/grafana'] }],
  ['ollama-opt-in', { main: 'github.com/ollama/ollama', paths: ['/bin/ollama', '/usr/bin/ollama', '/usr/local/bin/ollama'] }],
  ['testcontainers-ryuk', { main: ryukBuildInfoLock.mainModule, paths: [RYUK_BINARY_PATH] }],
  ['buildkit-builder', { main: 'github.com/moby/buildkit', paths: ['/usr/bin/buildkitd', '/usr/bin/buildctl'] }],
]);

export function localGoModuleScope(logicalName) {
  return reviewedModules.get(logicalName);
}

export function localGoBinaryPath(result, logicalName) {
  if (result.Class !== 'lang-pkgs' || result.Type !== 'gobinary' || typeof result.Target !== 'string') return null;
  const path = result.Target === '' && logicalName === 'testcontainers-ryuk'
    ? '/bin/ryuk'
    : '/' + result.Target.replace(/^\//, '');
  return localGoModuleScope(logicalName)?.paths.includes(path) ? path : null;
}

export function parseLocalGoBuildInfo(info, expectedMain) {
  const [header, ...lines] = typeof info === 'string' ? info.trimEnd().split(/\r?\n/) : [];
  const compiler = header?.match(/:\s+(go\d+\.\d+(?:\.\d+)?)$/)?.[1];
  if (!compiler) throw new Error('Go executable compiler identity is missing.');
  const records = lines.map((line) => line.split('\t').slice(1));
  const mains = records.filter(([kind]) => kind === 'mod');
  if (mains.length !== 1 || mains[0][1] !== expectedMain) {
    throw new Error('Go executable build metadata has an unexpected main module.');
  }
  const settings = new Map(records.filter(([kind]) => kind === 'build')
    .map(([, setting]) => {
      const equals = setting.indexOf('=');
      return [setting.slice(0, equals), setting.slice(equals + 1)];
    }));
  if (settings.has('vcs.revision') && !/^[a-f0-9]{40,64}$/.test(settings.get('vcs.revision'))) {
    throw new Error('Go executable VCS revision is malformed.');
  }
  if (settings.has('vcs.modified') && !['true', 'false'].includes(settings.get('vcs.modified'))) {
    throw new Error('Go executable VCS modified flag is malformed.');
  }

  const modules = new Set();
  for (const [index, [kind, name, version]] of records.entries()) {
    if (kind === 'mod' && name === expectedMain && ['', undefined, '(devel)'].includes(version)) modules.add(name);
    const [replacement, location, replacementVersion] = records[index + 1] ?? [];
    const workspaceModule = version === '(devel)' && replacement !== '=>';
    const localReplacement = replacement === '=>' && /^(?:\.\.?\/)/.test(location ?? '') && !replacementVersion;
    if (kind === 'dep' && name?.startsWith(expectedMain + '/') && (workspaceModule || localReplacement)) {
      modules.add(name);
    }
  }
  return modules;
}

function verifyRyukTransformation({ path, sha256, buildInfo, transformation }, modules, rawSbom, imageRef, ryukGoScan) {
  const lock = ryukBuildInfoLock;
  if (imageRef !== lock.imageRef || path !== RYUK_BINARY_PATH || sha256 !== lock.packedSha256
    || ryukGoScan?.binaryPath !== path || ryukGoScan.binarySha256 !== sha256) {
    throw new Error('Ryuk Go build info requires the reviewed image, binary SHA-256, and verified supplementary scan.');
  }
  if (transformation?.kind !== 'upx' || transformation.decoderVersion !== lock.upx.version
    || transformation.decoderSha256 !== lock.upx.binarySha256 || transformation.decodedSha256 !== lock.decodedSha256
    || transformation.upstreamReleaseRevision !== lock.upstreamReleaseRevision) {
    throw new Error('Ryuk Go build info has missing or unverified UPX transformation evidence.');
  }
  const main = (rawSbom.components ?? []).filter((component) => component?.purl === `pkg:golang/${lock.mainModule}`);
  const provenance = {
    'syft:package:foundBy': 'go-module-binary-cataloger',
    'syft:metadata:mainModule': lock.mainModule,
    'syft:metadata:goCompiledVersion': lock.compiler,
    'syft:location:0:path': RYUK_BINARY_PATH,
  };
  if (main.length !== 1 || main[0].type !== 'library' || main[0].version !== 'UNKNOWN'
    || !Array.isArray(main[0].properties) || Object.entries(provenance).some(([name, value]) => {
      const entries = main[0].properties.filter((property) => property?.name === name);
      return entries.length !== 1 || entries[0].value !== value;
    }) || !buildInfo.split(/\r?\n/, 1)[0].endsWith(`: ${lock.compiler}`)
    || modules.size !== 1 || !modules.has(lock.mainModule)) {
    throw new Error('Ryuk decoded Go main module does not match the reviewed Syft identity and compiler.');
  }
}

export function verifyLocalGoModules({ evidence, logicalName, imageId, imageRef, imageEvidenceSha256, rawSbomSha256, rawSbom, ryukGoScan }) {
  const scope = localGoModuleScope(logicalName);
  if (!scope || !evidence || evidence.schemaVersion !== 1 || evidence.logicalName !== logicalName
    || !/^sha256:[a-f0-9]{64}$/.test(imageId ?? '') || evidence.imageIdDigest !== imageId
    || !digest.test(imageEvidenceSha256 ?? '') || evidence.imageEvidenceSha256 !== imageEvidenceSha256
    || !digest.test(rawSbomSha256 ?? '') || evidence.rawSbomSha256 !== rawSbomSha256
    || !Array.isArray(evidence.binaries)) {
    throw new Error('Go local-module evidence is missing or is not bound to the exact image and Syft SBOM.');
  }
  const byPath = new Map();
  for (const binary of evidence.binaries) {
    const { path, sha256, buildInfo } = binary;
    if (!scope.paths.includes(path) || byPath.has(path) || !digest.test(sha256 ?? '')) {
      throw new Error('Go local-module evidence identifies an unexpected executable.');
    }
    const matches = (rawSbom?.components ?? []).filter((component) => component?.type === 'file' && component.name === path);
    const hashes = matches[0]?.hashes?.filter(({ alg }) => alg === 'SHA-256') ?? [];
    if (matches.length !== 1 || hashes.length !== 1 || hashes[0].content !== sha256) {
      throw new Error('Go executable SHA-256 disagrees with the independent Syft file record.');
    }
    const modules = parseLocalGoBuildInfo(buildInfo, scope.main);
    if (logicalName === 'testcontainers-ryuk') {
      verifyRyukTransformation(binary, modules, rawSbom, imageRef, ryukGoScan);
    } else if (binary.transformation !== undefined) {
      throw new Error('Unexpected Go binary transformation outside the reviewed Ryuk image.');
    }
    byPath.set(path, modules);
  }
  const componentModule = (entry, path) => {
    const purl = parsePackageUrl(entry?.purl);
    if (purl?.type !== 'golang'
      || !entry.properties?.some(({ name, value }) => /^syft:location:\d+:path$/.test(name) && value === path)) return null;
    return purl.segments.join('/');
  };
  const permitsPackage = (pkg, result) => {
    const path = localGoBinaryPath(result, logicalName);
    return Boolean(byPath.get(path)?.has(pkg.Name) && (rawSbom?.components ?? [])
      .some((entry) => componentModule(entry, path) === pkg.Name.toLowerCase()));
  };
  permitsPackage.permitsComponent = (entry) => {
    if (parsePackageUrl(entry?.purl)?.version !== null) return false;
    return [...byPath].some(([path, modules]) => modules.has(componentModule(entry, path)));
  };
  return permitsPackage;
}
