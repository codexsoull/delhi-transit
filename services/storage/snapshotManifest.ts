/**
 * Pure TypeScript manifest parser, URL security validator, and update policy
 * aligned 1:1 with Milestone 10A's `SnapshotManifest` contract.
 *
 * Kept free of React Native / Expo imports so it runs directly in Node CI.
 */

import {
  isSupportedSnapshotSchemaVersion,
  SUPPORTED_SNAPSHOT_SCHEMA_VERSIONS,
  type SnapshotMetadata,
} from './types';

export interface SnapshotManifestPayload {
  readonly schema_version: string;
  readonly snapshot_filename: string;
  readonly sqlite_sha256: string;
  readonly sqlite_size_bytes: number;
  readonly dataset_version_id: string;
  readonly verification_status: string;
  readonly graph_checksum_sha256: string;
  readonly ruleset_checksum_sha256: string | null;
  readonly operator_ids: readonly string[];
  readonly table_counts: Readonly<Record<string, number>>;
  readonly compiled_at_utc: string;
  readonly snapshot_url?: string;
}

export type SnapshotUpdateDecision =
  | 'INSTALL_NEW'
  | 'UPDATE_AVAILABLE'
  | 'UP_TO_DATE'
  | 'INCOMPATIBLE_SCHEMA'
  | 'VERIFICATION_DOWNGRADE_BLOCKED';

export class SnapshotManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotManifestError';
  }
}

export class SnapshotUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotUrlError';
  }
}

const SHA256_LOWERCASE_HEX_RE = /^[0-9a-f]{64}$/;
const SAFE_FILENAME_RE = /^[A-Za-z0-9._-]+$/;

function assertNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new SnapshotManifestError(
      `Manifest field '${fieldName}' must be a non-empty string.`,
    );
  }
  return value.trim();
}

/**
 * Strictly validates a decoded JSON object against the Milestone 10A
 * `SnapshotManifest` contract (`schema_version === "1.0.0"`).
 */
export function parseSnapshotManifest(raw: unknown): SnapshotManifestPayload {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotManifestError('Manifest payload must be a JSON object.');
  }

  const obj = raw as Record<string, unknown>;
  const schemaVersion = assertNonEmptyString(obj.schema_version, 'schema_version');
  if (!isSupportedSnapshotSchemaVersion(schemaVersion)) {
    throw new SnapshotManifestError(
      `Incompatible manifest schema_version '${schemaVersion}' (supported: ${SUPPORTED_SNAPSHOT_SCHEMA_VERSIONS.join(', ')}).`,
    );
  }

  const snapshotFilename = assertNonEmptyString(
    obj.snapshot_filename,
    'snapshot_filename',
  );
  if (
    snapshotFilename.includes('..') ||
    snapshotFilename.includes('/') ||
    snapshotFilename.includes('\\') ||
    !SAFE_FILENAME_RE.test(snapshotFilename)
  ) {
    throw new SnapshotManifestError(
      `Manifest field 'snapshot_filename' contains unsafe path characters: '${snapshotFilename}'.`,
    );
  }

  const sqliteSha256 = assertNonEmptyString(obj.sqlite_sha256, 'sqlite_sha256');
  if (!SHA256_LOWERCASE_HEX_RE.test(sqliteSha256)) {
    throw new SnapshotManifestError(
      "Manifest field 'sqlite_sha256' must be a 64-character lowercase hex SHA-256 digest.",
    );
  }

  const sqliteSizeBytes = obj.sqlite_size_bytes;
  if (
    typeof sqliteSizeBytes !== 'number' ||
    !Number.isSafeInteger(sqliteSizeBytes) ||
    sqliteSizeBytes <= 0
  ) {
    throw new SnapshotManifestError(
      "Manifest field 'sqlite_size_bytes' must be a positive safe integer.",
    );
  }

  const datasetVersionId = assertNonEmptyString(
    obj.dataset_version_id,
    'dataset_version_id',
  );
  const verificationStatus = assertNonEmptyString(
    obj.verification_status,
    'verification_status',
  );
  const graphChecksumSha256 = assertNonEmptyString(
    obj.graph_checksum_sha256,
    'graph_checksum_sha256',
  );

  let rulesetChecksumSha256: string | null = null;
  if (obj.ruleset_checksum_sha256 !== undefined && obj.ruleset_checksum_sha256 !== null) {
    if (typeof obj.ruleset_checksum_sha256 !== 'string') {
      throw new SnapshotManifestError(
        "Manifest field 'ruleset_checksum_sha256' must be a string or null.",
      );
    }
    const trimmed = obj.ruleset_checksum_sha256.trim();
    rulesetChecksumSha256 = trimmed.length > 0 ? trimmed : null;
  }

  if (
    !Array.isArray(obj.operator_ids) ||
    !obj.operator_ids.every((item): item is string => typeof item === 'string' && item.trim().length > 0)
  ) {
    throw new SnapshotManifestError(
      "Manifest field 'operator_ids' must be an array of non-empty strings.",
    );
  }

  if (
    typeof obj.table_counts !== 'object' ||
    obj.table_counts === null ||
    Array.isArray(obj.table_counts)
  ) {
    throw new SnapshotManifestError(
      "Manifest field 'table_counts' must be an object mapping table names to non-negative integers.",
    );
  }
  const tableCounts: Record<string, number> = {};
  for (const [table, count] of Object.entries(
    obj.table_counts as Record<string, unknown>,
  )) {
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
      throw new SnapshotManifestError(
        `Manifest table_counts['${table}'] must be a non-negative safe integer.`,
      );
    }
    tableCounts[table] = count;
  }

  const compiledAtUtc = assertNonEmptyString(obj.compiled_at_utc, 'compiled_at_utc');

  let snapshotUrl: string | undefined;
  if (obj.snapshot_url !== undefined && obj.snapshot_url !== null) {
    snapshotUrl = assertNonEmptyString(obj.snapshot_url, 'snapshot_url');
  }

  return {
    schema_version: schemaVersion,
    snapshot_filename: snapshotFilename,
    sqlite_sha256: sqliteSha256,
    sqlite_size_bytes: sqliteSizeBytes,
    dataset_version_id: datasetVersionId,
    verification_status: verificationStatus,
    graph_checksum_sha256: graphChecksumSha256,
    ruleset_checksum_sha256: rulesetChecksumSha256,
    operator_ids: obj.operator_ids.map((s) => s.trim()),
    table_counts: tableCounts,
    compiled_at_utc: compiledAtUtc,
    snapshot_url: snapshotUrl,
  };
}

function isLocalOrLanHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower === '127.0.0.1' || lower === '::1' || lower === '[::1]') {
    return true;
  }

  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (!ipv4Match) {
    return false;
  }

  const octets = ipv4Match.slice(1).map((part) => Number(part));
  if (octets.some((o) => o < 0 || o > 255)) {
    return false;
  }

  const [a, b] = octets as [number, number, number, number];
  // RFC1918 private LAN ranges + Android emulator host alias (10.0.2.2)
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

/**
 * Validates a manifest or snapshot download URL.
 * - Production (`allowInsecureLocalDev === false`): strictly requires `https:`.
 * - Dev (`allowInsecureLocalDev === true`): allows `https:`, plus `http:` ONLY
 *   for `localhost`, `127.0.0.1`, or RFC1918 private LAN IP addresses.
 */
export function validateDownloadUrl(
  rawUrl: string,
  options: { readonly allowInsecureLocalDev: boolean },
): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    throw new SnapshotUrlError('Download URL cannot be empty.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SnapshotUrlError(`Invalid download URL: '${trimmed}'.`);
  }

  if (parsed.protocol === 'https:') {
    return parsed.toString();
  }

  if (parsed.protocol === 'http:') {
    if (!options.allowInsecureLocalDev) {
      throw new SnapshotUrlError(
        'Insecure HTTP snapshot URLs are blocked outside local development mode. Use HTTPS.',
      );
    }
    if (!isLocalOrLanHost(parsed.hostname)) {
      throw new SnapshotUrlError(
        `Insecure HTTP URLs in dev mode are restricted to localhost or private LAN IPs (got '${parsed.hostname}').`,
      );
    }
    return parsed.toString();
  }

  throw new SnapshotUrlError(
    `Unsupported URL protocol '${parsed.protocol}' (only HTTPS is permitted).`,
  );
}

/**
 * Resolves the `.sqlite` download URL from either an explicit `manifest.snapshot_url`
 * or relative to `manifestUrl` using `manifest.snapshot_filename`, then validates it.
 */
export function resolveSnapshotDownloadUrl(
  manifestUrl: string,
  manifest: SnapshotManifestPayload,
  options: { readonly allowInsecureLocalDev: boolean },
): string {
  const resolved = manifest.snapshot_url
    ? manifest.snapshot_url
    : new URL(manifest.snapshot_filename, manifestUrl).toString();
  return validateDownloadUrl(resolved, options);
}

/**
 * Appends a fresh `_ts` query parameter to prevent stale HTTP/CDN caching
 * between a `.manifest.json` and its `.sqlite` payload.
 */
export function appendCacheBustParam(
  url: string,
  nonce: string | number = Date.now(),
): string {
  const parsed = new URL(url);
  parsed.searchParams.set('_ts', String(nonce));
  return parsed.toString();
}

/**
 * Resolves a build-time official snapshot manifest URL from an environment
 * variable (`EXPO_PUBLIC_SNAPSHOT_MANIFEST_URL`).
 *
 * - Returns `null` cleanly when unset or blank.
 * - Strictly enforces `https:` (even in `__DEV__`, official release feeds must
 *   use HTTPS; LAN `http://` is restricted exclusively to the `__DEV__` Local
 *   Snapshot Loader).
 * - Throws `SnapshotUrlError` if configured with an invalid or non-HTTPS URL.
 */
export function resolveOfficialManifestUrl(
  rawValue: string | undefined | null,
): string | null {
  if (rawValue === undefined || rawValue === null) {
    return null;
  }
  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return validateDownloadUrl(trimmed, { allowInsecureLocalDev: false });
}

/**
 * Evaluates whether a candidate manifest should be installed, skipped as
 * up-to-date, or blocked due to schema incompatibility or verification downgrade.
 */
export function evaluateSnapshotUpdate(
  current: SnapshotMetadata | null,
  candidate: SnapshotManifestPayload,
  options?: { readonly allowUnverifiedDowngrade?: boolean },
): SnapshotUpdateDecision {
  if (!isSupportedSnapshotSchemaVersion(candidate.schema_version)) {
    return 'INCOMPATIBLE_SCHEMA';
  }

  if (!current) {
    return 'INSTALL_NEW';
  }

  const allowDowngrade = options?.allowUnverifiedDowngrade === true;
  if (
    current.verificationStatus === 'verified' &&
    candidate.verification_status !== 'verified' &&
    !allowDowngrade
  ) {
    return 'VERIFICATION_DOWNGRADE_BLOCKED';
  }

  const sameSchema = current.schemaVersion === candidate.schema_version;
  const sameGraph =
    current.graphChecksumSha256 === candidate.graph_checksum_sha256;
  const sameRuleset =
    (current.rulesetChecksumSha256 ?? null) ===
    (candidate.ruleset_checksum_sha256 ?? null);

  if (sameSchema && sameGraph && sameRuleset) {
    return 'UP_TO_DATE';
  }

  return 'UPDATE_AVAILABLE';
}
