export function parseTrivyTimestamp(value) {
  if (typeof value !== 'string') return Number.NaN;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!match) return Number.NaN;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const [year, month, day, hour, minute, second] = [yearText, monthText, dayText, hourText, minuteText, secondText]
    .map(Number);
  if (year === 0 || hour > 23 || minute > 59 || second > 59) return Number.NaN;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return Number.NaN;
  }
  return Date.parse(value);
}

export function normalizeTrivyDatabaseMetadata(metadata, description = 'Trivy database metadata') {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
    || !Number.isSafeInteger(metadata.Version) || metadata.Version < 1) {
    throw new Error(`${description} has no valid schema version.`);
  }

  const normalized = {
    schemaVersion: metadata.Version,
    updatedAt: metadata.UpdatedAt,
    nextUpdate: metadata.NextUpdate,
    downloadedAt: metadata.DownloadedAt,
  };
  const timestamps = Object.entries(normalized).filter(([field]) => field !== 'schemaVersion');
  for (const [field, value] of timestamps) {
    if (!Number.isFinite(parseTrivyTimestamp(value))) {
      throw new Error(`${description} has no valid ${field} timestamp.`);
    }
  }

  const updatedAt = parseTrivyTimestamp(normalized.updatedAt);
  const nextUpdate = parseTrivyTimestamp(normalized.nextUpdate);
  const downloadedAt = parseTrivyTimestamp(normalized.downloadedAt);
  if (nextUpdate <= updatedAt) {
    throw new Error(`${description} nextUpdate must be later than updatedAt.`);
  }
  if (downloadedAt < updatedAt) {
    throw new Error(`${description} was downloaded before its update was published.`);
  }
  return normalized;
}

export function parseTrivyDatabaseMetadata(contents, description) {
  let metadata;
  try {
    metadata = JSON.parse(contents);
  } catch (error) {
    throw new Error(`${description} is invalid JSON: ${error.message}`);
  }
  return normalizeTrivyDatabaseMetadata(metadata, description);
}
