const PACKAGE_TYPE = /^[a-z0-9][a-z0-9.+-]*$/i;
const QUALIFIER_KEY = /^[a-z0-9._-]+$/i;
const INVALID_PERCENT_ESCAPE = /%(?![a-f0-9]{2})/i;

export function parsePackageUrl(value) {
  if (typeof value !== 'string' || !value.startsWith('pkg:') || /\s/.test(value)) return null;

  const fragmentIndex = value.indexOf('#');
  if (fragmentIndex !== value.lastIndexOf('#')) return null;
  const beforeSubpath = fragmentIndex < 0 ? value : value.slice(0, fragmentIndex);
  const subpath = fragmentIndex < 0 ? null : value.slice(fragmentIndex + 1);
  if (subpath !== null && !validSegments(subpath.split('/'))) return null;

  const queryIndex = beforeSubpath.indexOf('?');
  if (queryIndex !== beforeSubpath.lastIndexOf('?')) return null;
  const core = queryIndex < 0 ? beforeSubpath : beforeSubpath.slice(0, queryIndex);
  const query = queryIndex < 0 ? null : beforeSubpath.slice(queryIndex + 1);
  const separator = core.indexOf('/', 4);
  if (separator <= 4) return null;
  const type = core.slice(4, separator);
  if (!PACKAGE_TYPE.test(type)) return null;

  let packagePath = core.slice(separator + 1);
  const versionSeparator = packagePath.lastIndexOf('@');
  let version = null;
  if (versionSeparator >= 0) {
    if (versionSeparator !== packagePath.indexOf('@')) return null;
    version = decodePurlComponent(packagePath.slice(versionSeparator + 1));
    if (version === null || version.length === 0) return null;
    packagePath = packagePath.slice(0, versionSeparator);
  }
  const segments = packagePath.split('/');
  const decodedSegments = validSegments(segments);
  if (!decodedSegments) return null;

  const qualifiers = new Map();
  if (query !== null) {
    if (query.length === 0) return null;
    for (const pair of query.split('&')) {
      const equals = pair.indexOf('=');
      if (equals <= 0 || equals !== pair.lastIndexOf('=')) return null;
      const key = decodePurlComponent(pair.slice(0, equals));
      const qualifierValue = decodePurlComponent(pair.slice(equals + 1));
      if (key === null || !QUALIFIER_KEY.test(key) || !qualifierValue?.trim()
        || qualifiers.has(key.toLowerCase())) return null;
      qualifiers.set(key.toLowerCase(), qualifierValue);
    }
  }

  return { type: type.toLowerCase(), segments: decodedSegments, version, qualifiers: Object.fromEntries(qualifiers) };
}

function validSegments(segments) {
  if (segments.length === 0 || segments.some((segment) => segment.length === 0)) return null;
  const decoded = segments.map(decodePurlComponent);
  return decoded.some((segment) => !segment?.trim() || segment === '.' || segment === '..'
    || segment.includes('/') || segment.includes('\\')) ? null : decoded;
}

function decodePurlComponent(value) {
  if (INVALID_PERCENT_ESCAPE.test(value)) return null;
  try {
    const decoded = decodeURIComponent(value);
    return /[\x00-\x1f\x7f]/.test(decoded) ? null : decoded;
  }
  catch { return null; }
}
