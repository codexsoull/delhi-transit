/**
 * Pure TypeScript unit test suite for Milestone 11A snapshot manifest
 * validation, URL security policy, update decisioning, SHA-256 checksum gate,
 * and atomic install / cleanup guarantees.
 *
 * Strictly uses synthetic (`SYNTH_*`) fixtures and in-memory mock adapters.
 */

import {
  buildSnapshotCacheKey,
  filterCachedStations,
  SnapshotRepositoryCache,
} from '../storage/repositoryCache';
import {
  downloadAndInstallSnapshot,
  sha256Hex,
  SnapshotDownloadError,
  SnapshotIntegrityError,
  verifyBundledSnapshotBytes,
  type SnapshotDownloadState,
  type SnapshotFileSystem,
  type SnapshotInstaller,
  type SnapshotTransport,
} from '../storage/snapshotDownloader';
import {
  appendCacheBustParam,
  compareSnapshotVersions,
  DEFAULT_OFFICIAL_SNAPSHOT_MANIFEST_URL,
  evaluateSnapshotUpdate,
  formatCompiledAtUtc,
  formatSnapshotProvenanceLabel,
  formatSnapshotSyncErrorMessage,
  isPreviewSnapshotDataset,
  parseSnapshotManifest,
  resolveOfficialManifestUrl,
  shouldInstallBundledSnapshot,
  shouldSkipBundledAssetIo,
  SnapshotManifestError,
  SnapshotUrlError,
  validateDownloadUrl,
  type SnapshotManifestPayload,
} from '../storage/snapshotManifest';
import type { SnapshotMetadata } from '../storage/types';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function assertEqual<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(
      `Assertion failed (${label}): expected ${String(expected)}, got ${String(actual)}`,
    );
  }
}

function assertThrowsSync(
  fn: () => unknown,
  expectedErrorClass: new (...args: never[]) => Error,
  label: string,
): void {
  try {
    fn();
  } catch (error) {
    if (error instanceof expectedErrorClass) {
      return;
    }
    throw new Error(
      `Assertion failed (${label}): expected ${expectedErrorClass.name}, got ${
        error instanceof Error ? error.name : String(error)
      }`,
    );
  }
  throw new Error(`Assertion failed (${label}): expected synchronous throw.`);
}

async function assertThrowsAsync(
  fn: () => Promise<unknown>,
  expectedErrorClass: new (...args: never[]) => Error,
  label: string,
): Promise<void> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof expectedErrorClass) {
      return;
    }
    throw new Error(
      `Assertion failed (${label}): expected ${expectedErrorClass.name}, got ${
        error instanceof Error ? error.name : String(error)
      }`,
    );
  }
  throw new Error(`Assertion failed (${label}): expected async rejection.`);
}

function encodeUtf8(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    bytes[i] = text.charCodeAt(i) & 0xff;
  }
  return bytes;
}

const SYNTH_SQLITE_BYTES = encodeUtf8('SQLite format 3\0SYNTH_SNAPSHOT_PAYLOAD_V1');
const SYNTH_SQLITE_SHA256 = sha256Hex(SYNTH_SQLITE_BYTES);

function createValidSynthManifest(
  overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    schema_version: '1.0.0',
    snapshot_filename: 'synth_delhi_v1.sqlite',
    sqlite_sha256: SYNTH_SQLITE_SHA256,
    sqlite_size_bytes: SYNTH_SQLITE_BYTES.byteLength,
    dataset_version_id: 'SYNTH_VER_11A',
    verification_status: 'verified',
    graph_checksum_sha256: '1'.repeat(64),
    ruleset_checksum_sha256: '2'.repeat(64),
    operator_ids: ['SYNTH_OP_A'],
    table_counts: {
      stations: 5,
      boarding_nodes: 10,
      graph_edges: 12,
      fare_rules: 3,
    },
    compiled_at_utc: '2026-12-06T12:00:00Z',
    ...overrides,
  };
}

function createMockPipeline(config: {
  readonly manifestPayload: unknown;
  readonly downloadBytes?: Uint8Array;
  readonly downloadError?: Error;
  readonly currentMetadata?: SnapshotMetadata | null;
}) {
  const stagedFiles = new Map<string, Uint8Array>();
  const deletedPaths: string[] = [];
  const installedPaths: string[] = [];
  let activeMetadata: SnapshotMetadata | null = config.currentMetadata ?? null;

  const transport: SnapshotTransport = {
    async fetchJson(_url: string): Promise<unknown> {
      return config.manifestPayload;
    },
    async downloadBytes(_url: string): Promise<Uint8Array> {
      if (config.downloadError) {
        throw config.downloadError;
      }
      return config.downloadBytes ?? SYNTH_SQLITE_BYTES;
    },
  };

  const fileSystem: SnapshotFileSystem = {
    async stageBytesToTempFile(
      bytes: Uint8Array,
      preferredFilename: string,
    ): Promise<string> {
      const stagedPath = `tmp_staged_${preferredFilename}`;
      stagedFiles.set(stagedPath, bytes);
      return stagedPath;
    },
    async inspectStagedFile(stagedPath: string) {
      const bytes = stagedFiles.get(stagedPath);
      if (!bytes) {
        throw new Error(`Missing staged file: ${stagedPath}`);
      }
      return {
        sizeBytes: bytes.byteLength,
        sha256Hex: sha256Hex(bytes),
      };
    },
    async deleteStagedFile(stagedPath: string): Promise<void> {
      stagedFiles.delete(stagedPath);
      deletedPaths.push(stagedPath);
    },
  };

  const installer: SnapshotInstaller = {
    async getCurrentMetadata(): Promise<SnapshotMetadata | null> {
      return activeMetadata;
    },
    async installAtomically(stagedPath: string): Promise<SnapshotMetadata> {
      installedPaths.push(stagedPath);
      const manifest = config.manifestPayload as SnapshotManifestPayload;
      activeMetadata = {
        schemaVersion: manifest.schema_version,
        datasetVersionId: manifest.dataset_version_id,
        verificationStatus: manifest.verification_status,
        graphChecksumSha256: manifest.graph_checksum_sha256,
        rulesetChecksumSha256: manifest.ruleset_checksum_sha256,
        operatorIds: manifest.operator_ids,
        compiledAtUtc: manifest.compiled_at_utc,
      };
      return activeMetadata;
    },
  };

  return {
    transport,
    fileSystem,
    installer,
    stagedFiles,
    deletedPaths,
    installedPaths,
    getActiveMetadata: () => activeMetadata,
  };
}

const tests: { readonly name: string; readonly fn: () => Promise<void> | void }[] = [];

function registerTest(name: string, fn: () => Promise<void> | void): void {
  tests.push({ name, fn });
}

registerTest('Pure-TS SHA-256 matches FIPS 180-4 test vectors', () => {
  assertEqual(
    sha256Hex(new Uint8Array(0)),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    'SHA-256 empty',
  );
  assertEqual(
    sha256Hex(encodeUtf8('abc')),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    'SHA-256 "abc"',
  );
});

registerTest('Manifest validation accepts 1.0.0 and 1.1.0 and rejects malformed inputs', () => {
  const parsedV10 = parseSnapshotManifest(createValidSynthManifest({ schema_version: '1.0.0' }));
  assertEqual(parsedV10.schema_version, '1.0.0', 'schema_version 1.0.0');
  assertEqual(parsedV10.snapshot_filename, 'synth_delhi_v1.sqlite', 'snapshot_filename');
  assertEqual(parsedV10.sqlite_size_bytes, SYNTH_SQLITE_BYTES.byteLength, 'size');

  const parsedV11 = parseSnapshotManifest(createValidSynthManifest({ schema_version: '1.1.0' }));
  assertEqual(parsedV11.schema_version, '1.1.0', 'schema_version 1.1.0');
  assertEqual(
    evaluateSnapshotUpdate(null, parsedV11),
    'INSTALL_NEW',
    '1.1.0 manifest evaluates as INSTALL_NEW',
  );

  assertThrowsSync(
    () => parseSnapshotManifest(createValidSynthManifest({ schema_version: '2.0.0' })),
    SnapshotManifestError,
    'incompatible schema_version',
  );
  assertThrowsSync(
    () => parseSnapshotManifest(createValidSynthManifest({ sqlite_sha256: 'NOT_HEX' })),
    SnapshotManifestError,
    'invalid hex sha256',
  );
  assertThrowsSync(
    () => parseSnapshotManifest(createValidSynthManifest({ sqlite_size_bytes: 0 })),
    SnapshotManifestError,
    'zero byte size',
  );
  assertThrowsSync(
    () => parseSnapshotManifest(createValidSynthManifest({ sqlite_size_bytes: -12 })),
    SnapshotManifestError,
    'negative byte size',
  );
  assertThrowsSync(
    () =>
      parseSnapshotManifest(
        createValidSynthManifest({ snapshot_filename: '../escape.sqlite' }),
      ),
    SnapshotManifestError,
    'path traversal ..',
  );
  assertThrowsSync(
    () =>
      parseSnapshotManifest(
        createValidSynthManifest({ snapshot_filename: 'subdir/bad.sqlite' }),
      ),
    SnapshotManifestError,
    'path traversal slash',
  );
});

registerTest('URL security policy enforces HTTPS in prod and allows LAN/localhost only in dev', () => {
  assertEqual(
    validateDownloadUrl('https://snapshots.example.org/v1/manifest.json', {
      allowInsecureLocalDev: false,
    }),
    'https://snapshots.example.org/v1/manifest.json',
    'HTTPS allowed in prod',
  );

  assertThrowsSync(
    () =>
      validateDownloadUrl('http://192.168.1.5:8080/preview.manifest.json', {
        allowInsecureLocalDev: false,
      }),
    SnapshotUrlError,
    'HTTP blocked when allowInsecureLocalDev=false',
  );

  assertEqual(
    validateDownloadUrl('http://192.168.1.5:8080/preview.manifest.json', {
      allowInsecureLocalDev: true,
    }),
    'http://192.168.1.5:8080/preview.manifest.json',
    'RFC1918 LAN HTTP allowed in dev',
  );

  assertEqual(
    validateDownloadUrl('http://localhost:8080/preview.manifest.json', {
      allowInsecureLocalDev: true,
    }),
    'http://localhost:8080/preview.manifest.json',
    'localhost HTTP allowed in dev',
  );

  assertThrowsSync(
    () =>
      validateDownloadUrl('http://public.example.com/preview.manifest.json', {
        allowInsecureLocalDev: true,
      }),
    SnapshotUrlError,
    'public HTTP host still blocked in dev',
  );
});

registerTest('resolveOfficialManifestUrl handles unset/blank, accepts HTTPS, rejects HTTP', () => {
  assertEqual(resolveOfficialManifestUrl(undefined), null, 'undefined -> null');
  assertEqual(resolveOfficialManifestUrl(null), null, 'null -> null');
  assertEqual(resolveOfficialManifestUrl('   '), null, 'whitespace -> null');
  assertEqual(
    resolveOfficialManifestUrl(' https://releases.example.org/v1/manifest.json '),
    'https://releases.example.org/v1/manifest.json',
    'valid HTTPS accepted',
  );
  assertThrowsSync(
    () => resolveOfficialManifestUrl('http://192.168.1.5:8080/manifest.json'),
    SnapshotUrlError,
    'LAN HTTP rejected for official release feed',
  );
});

registerTest('Update policy covers INSTALL_NEW, UPDATE_AVAILABLE, UP_TO_DATE, and downgrade block', () => {
  const verifiedCandidate = parseSnapshotManifest(createValidSynthManifest());
  const unverifiedCandidate = parseSnapshotManifest(
    createValidSynthManifest({
      verification_status: 'unverified',
      graph_checksum_sha256: '9'.repeat(64),
    }),
  );

  assertEqual(
    evaluateSnapshotUpdate(null, verifiedCandidate),
    'INSTALL_NEW',
    'no current snapshot -> INSTALL_NEW',
  );

  const currentVerified: SnapshotMetadata = {
    schemaVersion: '1.0.0',
    datasetVersionId: 'SYNTH_VER_11A',
    verificationStatus: 'verified',
    graphChecksumSha256: '1'.repeat(64),
    rulesetChecksumSha256: '2'.repeat(64),
    operatorIds: ['SYNTH_OP_A'],
    compiledAtUtc: '2026-12-06T12:00:00Z',
  };

  assertEqual(
    evaluateSnapshotUpdate(currentVerified, verifiedCandidate),
    'UP_TO_DATE',
    'matching graph + ruleset checksums -> UP_TO_DATE',
  );

  const newerVerified = parseSnapshotManifest(
    createValidSynthManifest({ graph_checksum_sha256: '3'.repeat(64) }),
  );
  assertEqual(
    evaluateSnapshotUpdate(currentVerified, newerVerified),
    'UPDATE_AVAILABLE',
    'changed graph checksum -> UPDATE_AVAILABLE',
  );

  assertEqual(
    evaluateSnapshotUpdate(currentVerified, unverifiedCandidate),
    'VERIFICATION_DOWNGRADE_BLOCKED',
    'verified -> unverified blocked by default',
  );

  assertEqual(
    evaluateSnapshotUpdate(currentVerified, unverifiedCandidate, {
      allowUnverifiedDowngrade: true,
    }),
    'UPDATE_AVAILABLE',
    'verified -> unverified allowed only with explicit override',
  );
});

registerTest('End-to-end downloadAndInstallSnapshot happy path verifies checksum and installs atomically', async () => {
  const mock = createMockPipeline({
    manifestPayload: createValidSynthManifest(),
  });
  const states: SnapshotDownloadState[] = [];

  const result = await downloadAndInstallSnapshot(
    'https://snapshots.example.org/releases/manifest.json',
    {
      transport: mock.transport,
      fileSystem: mock.fileSystem,
      installer: mock.installer,
      allowInsecureLocalDev: false,
      onStateChange: (s) => states.push(s),
    },
  );

  assertEqual(result.status, 'completed', 'happy path status');
  assertEqual(result.decision, 'INSTALL_NEW', 'decision');
  assertEqual(mock.installedPaths.length, 1, 'installer called once');
  assertEqual(mock.deletedPaths.length, 0, 'installed file not deleted on success');
  assert(
    states.includes('fetching_manifest') &&
      states.includes('validating_manifest') &&
      states.includes('downloading') &&
      states.includes('verifying_checksum') &&
      states.includes('installing') &&
      states.includes('completed'),
    'all expected lifecycle states emitted',
  );
});

registerTest('Byte-size mismatch rejects before install and deletes staged temp file', async () => {
  const truncatedBytes = SYNTH_SQLITE_BYTES.slice(0, SYNTH_SQLITE_BYTES.byteLength - 4);
  const mock = createMockPipeline({
    manifestPayload: createValidSynthManifest(),
    downloadBytes: truncatedBytes,
  });

  await assertThrowsAsync(
    () =>
      downloadAndInstallSnapshot('https://snapshots.example.org/releases/manifest.json', {
        transport: mock.transport,
        fileSystem: mock.fileSystem,
        installer: mock.installer,
        allowInsecureLocalDev: false,
      }),
    SnapshotIntegrityError,
    'size mismatch throws SnapshotIntegrityError',
  );

  assertEqual(mock.installedPaths.length, 0, 'installer must NEVER be called');
  assertEqual(mock.deletedPaths.length, 1, 'staged temp file deleted');
  assertEqual(mock.stagedFiles.size, 0, 'zero lingering temp files');
});

registerTest('SHA-256 tamper rejection blocks install and deletes staged temp file', async () => {
  const tamperedBytes = new Uint8Array(SYNTH_SQLITE_BYTES);
  tamperedBytes[tamperedBytes.length - 1] = tamperedBytes[tamperedBytes.length - 1]! ^ 0xff;
  assertEqual(tamperedBytes.byteLength, SYNTH_SQLITE_BYTES.byteLength, 'same byte size');

  const mock = createMockPipeline({
    manifestPayload: createValidSynthManifest(),
    downloadBytes: tamperedBytes,
  });

  await assertThrowsAsync(
    () =>
      downloadAndInstallSnapshot('https://snapshots.example.org/releases/manifest.json', {
        transport: mock.transport,
        fileSystem: mock.fileSystem,
        installer: mock.installer,
        allowInsecureLocalDev: false,
      }),
    SnapshotIntegrityError,
    'SHA-256 mismatch throws SnapshotIntegrityError',
  );

  assertEqual(mock.installedPaths.length, 0, 'installer must NEVER be called on tamper');
  assertEqual(mock.deletedPaths.length, 1, 'tampered temp file deleted');
  assertEqual(mock.stagedFiles.size, 0, 'zero lingering temp files');
});

registerTest('Network failure preserves existing active snapshot and leaves zero temp files', async () => {
  const existingMeta: SnapshotMetadata = {
    schemaVersion: '1.0.0',
    datasetVersionId: 'SYNTH_VER_OLD',
    verificationStatus: 'verified',
    graphChecksumSha256: '0'.repeat(64),
    rulesetChecksumSha256: null,
    operatorIds: ['SYNTH_OP_A'],
    compiledAtUtc: '2026-12-01T00:00:00Z',
  };

  const mock = createMockPipeline({
    manifestPayload: createValidSynthManifest(),
    downloadError: new SnapshotDownloadError('Simulated network drop'),
    currentMetadata: existingMeta,
  });

  await assertThrowsAsync(
    () =>
      downloadAndInstallSnapshot('https://snapshots.example.org/releases/manifest.json', {
        transport: mock.transport,
        fileSystem: mock.fileSystem,
        installer: mock.installer,
        allowInsecureLocalDev: false,
      }),
    SnapshotDownloadError,
    'network error propagated',
  );

  assertEqual(mock.installedPaths.length, 0, 'installer not called');
  assertEqual(mock.stagedFiles.size, 0, 'no staged files left behind');
  assertEqual(
    mock.getActiveMetadata()?.datasetVersionId,
    'SYNTH_VER_OLD',
    'previous active snapshot untouched',
  );
});

registerTest('Cache-busting helper, integrity error context & bundled snapshot byte verification', async () => {
  assertEqual(
    appendCacheBustParam('http://192.168.1.3:8787/dev_lan.manifest.json', 12345),
    'http://192.168.1.3:8787/dev_lan.manifest.json?_ts=12345',
    'appends _ts query parameter cleanly',
  );
  assertEqual(
    appendCacheBustParam('https://example.org/manifest.json?channel=preview&_ts=1', 999),
    'https://example.org/manifest.json?channel=preview&_ts=999',
    'preserves existing params and refreshes _ts',
  );

  const manifestObj = createValidSynthManifest();
  const parsedManifest = parseSnapshotManifest(manifestObj);
  const validInfo = verifyBundledSnapshotBytes(SYNTH_SQLITE_BYTES, parsedManifest);
  assertEqual(validInfo.sizeBytes, SYNTH_SQLITE_BYTES.byteLength, 'bundled size verified');
  assertEqual(validInfo.sha256Hex, SYNTH_SQLITE_SHA256, 'bundled SHA-256 verified');

  assertThrowsSync(
    () => verifyBundledSnapshotBytes(new Uint8Array([1, 2, 3]), parsedManifest),
    SnapshotIntegrityError,
    'bundled byte-size mismatch rejects before sqlite deserialization',
  );

  const tampered = new Uint8Array(SYNTH_SQLITE_BYTES);
  tampered[0] = (tampered[0]! ^ 0xff) & 0xff;
  assertThrowsSync(
    () => verifyBundledSnapshotBytes(tampered, parsedManifest),
    SnapshotIntegrityError,
    'bundled SHA-256 tamper rejects before sqlite deserialization',
  );

  const mock = createMockPipeline({
    manifestPayload: manifestObj,
    downloadBytes: new Uint8Array([9, 8, 7]),
  });
  let caughtMessage = '';
  try {
    await downloadAndInstallSnapshot('https://snapshots.example.org/releases/manifest.json', {
      transport: mock.transport,
      fileSystem: mock.fileSystem,
      installer: mock.installer,
      allowInsecureLocalDev: false,
    });
  } catch (err) {
    caughtMessage = err instanceof Error ? err.message : String(err);
  }
  assert(
    caughtMessage.includes('https://snapshots.example.org/releases/manifest.json'),
    'size mismatch diagnostic includes manifest URL',
  );
  assert(
    caughtMessage.includes(parsedManifest.snapshot_filename),
    'size mismatch diagnostic includes snapshot filename',
  );
  assertEqual(mock.stagedFiles.size, 0, 'temp staged file deleted after mismatch');
});

registerTest('Bundled bootstrap upgrades, OTA downgrade blocking, timestamp & offline error formatting', () => {
  const installedV11: SnapshotMetadata = {
    schemaVersion: '1.1.0',
    datasetVersionId: 'DMRC_OLD',
    verificationStatus: 'unverified',
    graphChecksumSha256: '1'.repeat(64),
    rulesetChecksumSha256: '2'.repeat(64),
    operatorIds: ['DMRC'],
    compiledAtUtc: '2026-12-06T17:18:39.488234+00:00',
  };
  const installedV13: SnapshotMetadata = {
    schemaVersion: '1.3.0',
    datasetVersionId: 'DMRC_NEW',
    verificationStatus: 'unverified',
    graphChecksumSha256: '3'.repeat(64),
    rulesetChecksumSha256: '4'.repeat(64),
    operatorIds: ['DMRC', 'NMRC', 'RAPID_METRO'],
    compiledAtUtc: '2026-12-13T07:15:39.488234+00:00',
  };

  const remoteV11 = parseSnapshotManifest(
    createValidSynthManifest({
      schema_version: '1.1.0',
      compiled_at_utc: '2026-12-06T17:18:39.488234+00:00',
      verification_status: 'unverified',
    }),
  );
  const bundledV13 = parseSnapshotManifest(
    createValidSynthManifest({
      schema_version: '1.3.0',
      compiled_at_utc: '2026-12-13T07:15:39.488234+00:00',
      verification_status: 'unverified',
    }),
  );

  // Version ordering
  assert(
    compareSnapshotVersions(
      { schemaVersion: '1.3.0', compiledAtUtc: '2026-12-13T07:15:00Z' },
      { schemaVersion: '1.1.0', compiledAtUtc: '2026-12-06T17:18:00Z' },
    ) > 0,
    '1.3.0 > 1.1.0',
  );
  assert(
    compareSnapshotVersions(
      { schemaVersion: '1.3.0', compiledAtUtc: '2026-12-14T00:00:00Z' },
      { schemaVersion: '1.3.0', compiledAtUtc: '2026-12-13T07:15:00Z' },
    ) > 0,
    'same schema compares compiledAtUtc chronologically',
  );

  // Bundled bootstrap & auto-upgrade
  assertEqual(shouldInstallBundledSnapshot(null, bundledV13), true, 'fresh install installs bundled 1.3.0');
  assertEqual(
    shouldInstallBundledSnapshot(installedV11, bundledV13),
    true,
    'stale installed 1.1.0 auto-upgrades to bundled 1.3.0',
  );
  assertEqual(
    shouldInstallBundledSnapshot(installedV13, bundledV13),
    false,
    'equal bundled version skips redundant reinstall',
  );
  assertEqual(
    shouldInstallBundledSnapshot(
      { ...installedV13, compiledAtUtc: '2026-12-20T00:00:00Z' },
      bundledV13,
    ),
    false,
    'bundled bootstrap never downgrades newer installed OTA snapshot',
  );

  // OTA downgrade blocking
  assertEqual(
    evaluateSnapshotUpdate(installedV13, remoteV11),
    'UP_TO_DATE',
    'OTA downgrade 1.3.0 -> 1.1.0 blocked as UP_TO_DATE',
  );
  assertEqual(
    evaluateSnapshotUpdate(
      { ...installedV13, compiledAtUtc: '2026-12-20T00:00:00Z' },
      bundledV13,
    ),
    'UP_TO_DATE',
    'OTA downgrade to older compiled_at_utc blocked as UP_TO_DATE',
  );

  // Timestamp & offline error formatting
  assertEqual(
    formatCompiledAtUtc('2026-12-13T07:15:39.488234+00:00'),
    '13 Dec 2026, 07:15 UTC',
    'formats ISO UTC cleanly',
  );
  assertEqual(
    formatSnapshotSyncErrorMessage(
      new Error(
        'fetch failed: java.net.UnknownHostException: Unable to resolve host "github.com": No address associated with hostname',
      ),
    ),
    'No internet connection. Connect to Wi-Fi or mobile data to check for updates.',
    'maps Java DNS failure to friendly offline copy',
  );

  // Preview pill visibility & provenance label
  assertEqual(isPreviewSnapshotDataset(null), false, 'null metadata -> no Preview badge');
  assertEqual(
    isPreviewSnapshotDataset({ ...installedV13, datasetVersionId: 'dmrc_preview_14a' }),
    true,
    'preview dataset shows Preview badge',
  );
  assertEqual(
    isPreviewSnapshotDataset({ ...installedV13, datasetVersionId: 'dmrc_ncr_v1.0.0' }),
    false,
    'production dataset hides Preview badge',
  );
  assertEqual(
    formatSnapshotProvenanceLabel({ ...installedV13, verificationStatus: 'unverified' }),
    'OTD GTFS + Verified Overlays',
    'v1.3.0 provenance label avoids raw unverified string',
  );
  assertEqual(
    formatSnapshotProvenanceLabel({ ...installedV13, verificationStatus: 'verified' }),
    'Verified',
    'verified provenance label',
  );

  // Fast-path asset I/O skip gate
  assertEqual(
    shouldSkipBundledAssetIo(installedV13, bundledV13, false),
    true,
    'skips bundled .sqlite read/SHA-256 when installed matches bundled',
  );
  assertEqual(
    shouldSkipBundledAssetIo(
      { ...installedV13, compiledAtUtc: '2026-12-20T00:00:00Z' },
      bundledV13,
      false,
    ),
    true,
    'skips bundled .sqlite read/SHA-256 when installed is newer',
  );
  assertEqual(
    shouldSkipBundledAssetIo(null, bundledV13, true),
    true,
    'skips bundled .sqlite read/SHA-256 when suppressed by user removal',
  );
  assertEqual(
    shouldSkipBundledAssetIo(null, bundledV13, false),
    false,
    'runs asset load/verify only on fresh install',
  );
  assertEqual(
    shouldSkipBundledAssetIo(installedV11, bundledV13, false),
    false,
    'runs asset load/verify on upgrade',
  );
});

registerTest('SnapshotRepositoryCache deduplicates queries, caches reads & invalidates on snapshot change', async () => {
  const cache = new SnapshotRepositoryCache();
  const key1 = buildSnapshotCacheKey('snap_v1.sqlite', {
    schemaVersion: '1.3.0',
    datasetVersionId: 'SYNTH_V1',
    verificationStatus: 'unverified',
    graphChecksumSha256: '1'.repeat(64),
    rulesetChecksumSha256: null,
    operatorIds: ['SYNTH'],
    compiledAtUtc: '2026-12-13T00:00:00Z',
  });
  const key2 = buildSnapshotCacheKey('snap_v1.sqlite', {
    schemaVersion: '1.3.0',
    datasetVersionId: 'SYNTH_V1',
    verificationStatus: 'unverified',
    graphChecksumSha256: '2'.repeat(64),
    rulesetChecksumSha256: null,
    operatorIds: ['SYNTH'],
    compiledAtUtc: '2026-12-14T00:00:00Z',
  });

  let loadCalls = 0;
  const loader = async () => {
    loadCalls += 1;
    return [
      {
        stationId: '518',
        stationName: 'Delta 1',
        normalizedName: 'delta 1',
        latitude: 28.481,
        longitude: 77.515,
        operatorId: 'NMRC',
      },
      {
        stationId: '234',
        stationName: 'Noida Sec-52',
        normalizedName: 'noida sec-52',
        latitude: 28.5868,
        longitude: 77.3727,
        operatorId: 'DMRC',
      },
    ];
  };

  // Concurrent + sequential hits share 1 single loader invocation
  const [r1, r2] = await Promise.all([
    cache.getOrLoad(key1, 'stations', loader),
    cache.getOrLoad(key1, 'stations', loader),
  ]);
  const r3 = await cache.getOrLoad(key1, 'stations', loader);
  assertEqual(loadCalls, 1, 'cache deduplicates concurrent & repeated reads');
  assertEqual(r1.length, 2, 'returns cached stations');
  assertEqual(r2, r1, 'concurrent callers receive exact cached reference');
  assertEqual(r3, r1, 'subsequent callers receive cached reference');

  // Synchronous in-memory station + alias filter
  const aliases = [
    { stationId: '518', aliasName: 'Delta-1' },
    { stationId: '518', aliasName: 'Delta 1 Greater Noida' },
  ];
  assertEqual(filterCachedStations('delta 1', r3, aliases)[0]?.stationId, '518', 'delta 1 match');
  assertEqual(filterCachedStations('delta-1', r3, aliases)[0]?.stationId, '518', 'delta-1 alias match');
  assertEqual(
    filterCachedStations('delta 1 greater noida', r3, aliases)[0]?.stationId,
    '518',
    'delta 1 greater noida alias match',
  );

  // Snapshot upgrade/key change invalidates cache cleanly
  await cache.getOrLoad(key2, 'stations', loader);
  assertEqual(loadCalls, 2, 'key change invalidates cache and reloads once');
});

registerTest('snapshot-latest default OTA pointer treats matching v1.2.1 as UP_TO_DATE and newer compiled_at_utc as UPDATE_AVAILABLE', () => {
  assertEqual(
    DEFAULT_OFFICIAL_SNAPSHOT_MANIFEST_URL,
    'https://github.com/codexsoull/delhi-transit/releases/download/snapshot-latest/latest.manifest.json',
    'stable unversioned snapshot-latest pointer URL',
  );
  assertEqual(
    resolveOfficialManifestUrl(DEFAULT_OFFICIAL_SNAPSHOT_MANIFEST_URL),
    DEFAULT_OFFICIAL_SNAPSHOT_MANIFEST_URL,
    'default OTA pointer passes strict HTTPS validation',
  );

  const installedV121: SnapshotMetadata = {
    schemaVersion: '1.5.0',
    datasetVersionId: 'dmrc_ncr_v1.2.1',
    verificationStatus: 'unverified',
    graphChecksumSha256: 'a'.repeat(64),
    rulesetChecksumSha256: 'b'.repeat(64),
    operatorIds: ['DMRC', 'NMRC', 'RAPID_METRO'],
    compiledAtUtc: '2026-12-21T06:00:38.772474+00:00',
  };

  const latestMatching = parseSnapshotManifest(
    createValidSynthManifest({
      schema_version: '1.5.0',
      dataset_version_id: 'dmrc_ncr_v1.2.1',
      verification_status: 'unverified',
      graph_checksum_sha256: 'a'.repeat(64),
      ruleset_checksum_sha256: 'b'.repeat(64),
      operator_ids: ['DMRC', 'NMRC', 'RAPID_METRO'],
      compiled_at_utc: '2026-12-21T06:00:38.772474+00:00',
      snapshot_filename: 'delhi_transit_v1.2.1.sqlite',
      snapshot_url:
        'https://github.com/codexsoull/delhi-transit/releases/download/snapshot-latest/delhi_transit_v1.2.1.sqlite',
    }),
  );
  assertEqual(
    evaluateSnapshotUpdate(installedV121, latestMatching),
    'UP_TO_DATE',
    'matching v1.2.1 on snapshot-latest is UP_TO_DATE',
  );

  const latestNewer = parseSnapshotManifest(
    createValidSynthManifest({
      schema_version: '1.5.0',
      dataset_version_id: 'dmrc_ncr_v1.2.2',
      verification_status: 'unverified',
      graph_checksum_sha256: 'c'.repeat(64),
      ruleset_checksum_sha256: 'b'.repeat(64),
      operator_ids: ['DMRC', 'NMRC', 'RAPID_METRO'],
      compiled_at_utc: '2026-12-28T09:00:00+00:00',
      snapshot_filename: 'delhi_transit_v1.2.2.sqlite',
      snapshot_url:
        'https://github.com/codexsoull/delhi-transit/releases/download/snapshot-latest/delhi_transit_v1.2.2.sqlite',
    }),
  );
  assertEqual(
    evaluateSnapshotUpdate(installedV121, latestNewer),
    'UPDATE_AVAILABLE',
    'newer compiled_at_utc on snapshot-latest triggers UPDATE_AVAILABLE',
  );
});

async function runAll(): Promise<void> {
  let passed = 0;
  let failed = 0;

  for (const testCase of tests) {
    try {
      await testCase.fn();
      passed += 1;
      console.log(`PASS: ${testCase.name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL: ${testCase.name}`);
      console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    }
  }

  console.log(`\nSnapshot Downloader Tests: ${passed}/${tests.length} passed, ${failed} failed.`);
  if (failed > 0) {
    throw new Error(`${failed} snapshot downloader test(s) failed.`);
  }
}

runAll().catch((err) => {
  console.error(err);
  throw err;
});
