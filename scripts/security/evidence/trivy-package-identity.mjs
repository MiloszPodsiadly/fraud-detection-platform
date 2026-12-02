import { parsePackageUrl } from './package-url.mjs';

const osTypes = new Map([
  ['alpine', 'apk'],
  ['debian', 'deb'],
  ['ubuntu', 'deb'],
  ['redhat', 'rpm'],
]);

const languageTypes = new Map([
  ['jar', 'maven'],
  ['node-pkg', 'npm'],
  ['python-pkg', 'pypi'],
  ['gobinary', 'golang'],
]);

export function trivyResultPackageType(result) {
  if (result.Class === 'os-pkgs') return osTypes.get(result.Type);
  if (result.Class === 'lang-pkgs') return languageTypes.get(result.Type);
}

export function validateTrivyPackageIdentity(pkg, result, purlType, verifiedLocalGoModule) {
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)
    || !isToken(pkg.Name)
    || (pkg.Release !== undefined && !isToken(pkg.Release))
    || (pkg.Epoch !== undefined && (!Number.isSafeInteger(pkg.Epoch) || pkg.Epoch < 0))
    || (pkg.Arch !== undefined && !isToken(pkg.Arch))) {
    throw new Error('package inventory contains a malformed package identity');
  }
  const localGo = purlType === 'golang' && result.Type === 'gobinary' && (pkg.Version === undefined || pkg.Version === '')
    && verifiedLocalGoModule?.(pkg, result) === true;
  if (!localGo && !isToken(pkg.Version)) throw new Error(`package ${pkg.Name} has a malformed package identity with no valid version`);

  const identifier = pkg.Identifier;
  if (!identifier || typeof identifier !== 'object' || Array.isArray(identifier)
    || typeof identifier.PURL !== 'string') {
    throw new Error(`package ${pkg.Name} has no package URL`);
  }
  const purl = parsePackageUrl(identifier.PURL);
  if (!purl) throw new Error(`package ${pkg.Name} has an invalid package URL`);
  if (purl.type !== purlType) throw new Error(`package ${pkg.Name} has a package URL type inconsistent with its scan result`);

  if (result.Class === 'os-pkgs') {
    validateOsPackage(pkg, result.Type, purl);
  } else {
    validateLanguagePackage(pkg, purl, localGo);
  }

  // Trivy 0.76.2 keeps epoch out of the PURL version and emits a qualifier only for nonzero epochs.
  const epoch = pkg.Epoch ? String(pkg.Epoch) : undefined;
  if (purl.qualifiers.epoch !== epoch) throw new Error(`package ${pkg.Name} epoch does not match its package URL`);
  if (purl.qualifiers.arch !== pkg.Arch) throw new Error(`package ${pkg.Name} architecture does not match its package URL`);
  return purl.type;
}

function validateOsPackage(pkg, distro, purl) {
  const name = purl.type === 'apk' ? pkg.Name.toLowerCase() : pkg.Name;
  if (purl.segments.length !== 2 || purl.segments[0] !== distro || purl.segments[1] !== name) {
    throw new Error(`package ${pkg.Name} name or namespace does not match its package URL`);
  }
  if (pkg.Arch === undefined || (pkg.Arch === 'None' && (purl.type !== 'rpm' || pkg.Name !== 'gpg-pubkey'))) {
    throw new Error(`package ${pkg.Name} has an invalid OS package architecture`);
  }
  if (!isToken(purl.qualifiers.distro)
    || (purl.type !== 'apk' && !purl.qualifiers.distro.startsWith(`${distro}-`))) {
    throw new Error(`package ${pkg.Name} has an invalid distribution qualifier`);
  }
  if (purl.type === 'apk' && (pkg.Release !== undefined || pkg.Epoch)) {
    throw new Error(`package ${pkg.Name} has an invalid APK release or epoch`);
  }
  const version = pkg.Release === undefined ? pkg.Version : `${pkg.Version}-${pkg.Release}`;
  verifyVersion(pkg, purl, version);
}

function validateLanguagePackage(pkg, purl, localGo) {
  let matchesName;
  switch (purl.type) {
    case 'maven':
      matchesName = purl.segments.length === 2 && purl.segments.join(':') === pkg.Name;
      break;
    case 'pypi':
      matchesName = purl.segments.length === 1 && purl.segments[0] === pkg.Name.toLowerCase().replaceAll('_', '-');
      break;
    default:
      matchesName = purl.segments.join('/') === pkg.Name.toLowerCase();
  }
  if (!matchesName) throw new Error(`package ${pkg.Name} name or namespace does not match its package URL`);
  if (pkg.Release !== undefined || pkg.Epoch) throw new Error(`package ${pkg.Name} has an invalid language package release or epoch`);
  verifyVersion(pkg, purl, localGo ? null : pkg.Version);
}

function verifyVersion(pkg, purl, expected) {
  if (purl.version !== expected) throw new Error(`package ${pkg.Name} version does not match its package URL`);
}

function isToken(value) {
  return typeof value === 'string' && value.length > 0 && !/[\s\x00-\x1f\x7f]/.test(value);
}
