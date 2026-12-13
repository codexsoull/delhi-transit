/**
 * Pure TypeScript offline snapshot downloader and SHA-256 verification gate.
 *
 * Uses dependency-injected transport, staging filesystem, and atomic installer
 * adapters so both the Expo runtime and Node CI unit tests execute the exact
 * same security and integrity verification pipeline.
 */

import {
  evaluateSnapshotUpdate,
  parseSnapshotManifest,
  resolveSnapshotDownloadUrl,
  validateDownloadUrl,
  type SnapshotManifestPayload,
  type SnapshotUpdateDecision,
} from './snapshotManifest';
import type { SnapshotMetadata } from './types';

export type SnapshotDownloadState =
  | 'fetching_manifest'
  | 'validating_manifest'
  | 'downloading'
  | 'verifying_checksum'
  | 'installing'
  | 'completed'
  | 'up_to_date'
  | 'failed';

export class SnapshotDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotDownloadError';
  }
}

export class SnapshotIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotIntegrityError';
  }
}

export interface StagedFileVerification {
  readonly sizeBytes: number;
  readonly sha256Hex: string;
}

/**
 * Verifies raw bundled SQLite bytes against the paired manifest's exact byte
 * size and SHA-256 checksum before opening or copying into SQLite storage.
 */
export function verifyBundledSnapshotBytes(
  bytes: Uint8Array,
  manifest: SnapshotManifestPayload,
): StagedFileVerification {
  if (bytes.byteLength !== manifest.sqlite_size_bytes) {
    throw new SnapshotIntegrityError(
      `Bundled snapshot size mismatch: expected ${manifest.sqlite_size_bytes} bytes, got ${bytes.byteLength} bytes (file: ${manifest.snapshot_filename}, dataset: ${manifest.dataset_version_id}, schema: ${manifest.schema_version}).`,
    );
  }
  const actualSha = sha256Hex(bytes);
  if (actualSha !== manifest.sqlite_sha256) {
    throw new SnapshotIntegrityError(
      `Bundled snapshot SHA-256 mismatch: expected ${manifest.sqlite_sha256}, got ${actualSha} (file: ${manifest.snapshot_filename}, dataset: ${manifest.dataset_version_id}, schema: ${manifest.schema_version}).`,
    );
  }
  return {
    sizeBytes: bytes.byteLength,
    sha256Hex: actualSha,
  };
}

export interface SnapshotTransport {
  fetchJson(url: string): Promise<unknown>;
  downloadBytes(url: string): Promise<Uint8Array>;
}

export interface SnapshotFileSystem {
  /** Writes downloaded bytes to a unique temporary staging path/database name. */
  stageBytesToTempFile(
    bytes: Uint8Array,
    preferredFilename: string,
  ): Promise<string>;
  /** Computes exact byte size and lowercase SHA-256 hex digest of a staged file. */
  inspectStagedFile(stagedPath: string): Promise<StagedFileVerification>;
  /** Deletes a staged temp file (must be safe/idempotent if already removed). */
  deleteStagedFile(stagedPath: string): Promise<void>;
}

export interface SnapshotInstaller {
  getCurrentMetadata(): Promise<SnapshotMetadata | null>;
  installAtomically(stagedPath: string): Promise<SnapshotMetadata>;
}

export interface DownloadAndInstallOptions {
  readonly transport: SnapshotTransport;
  readonly fileSystem: SnapshotFileSystem;
  readonly installer: SnapshotInstaller;
  readonly allowInsecureLocalDev: boolean;
  readonly allowUnverifiedDowngrade?: boolean;
  readonly allowVersionDowngrade?: boolean;
  readonly onStateChange?: (state: SnapshotDownloadState) => void;
}

export interface DownloadAndInstallResult {
  readonly status: 'completed' | 'up_to_date';
  readonly decision: SnapshotUpdateDecision;
  readonly manifest: SnapshotManifestPayload;
  readonly metadata: SnapshotMetadata;
}

// ---------------------------------------------------------------------------
// Pure TypeScript FIPS 180-4 SHA-256 implementation (zero external deps)
// ---------------------------------------------------------------------------

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/**
 * Computes the standard lowercase 64-char hex SHA-256 digest of a `Uint8Array`.
 */
export function sha256Hex(bytes: Uint8Array): string {
  const len = bytes.byteLength;
  const bitLenHi = Math.floor(len / 0x20000000);
  const bitLenLo = (len << 3) >>> 0;

  const paddedLen = (((len + 9 + 63) >> 6) << 6);
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes, 0);
  padded[len] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

// ---------------------------------------------------------------------------
// Download, Verification Gate & Atomic Install Orchestrator
// ---------------------------------------------------------------------------

export async function downloadAndInstallSnapshot(
  manifestUrl: string,
  options: DownloadAndInstallOptions,
): Promise<DownloadAndInstallResult> {
  const emit = (state: SnapshotDownloadState) => {
    options.onStateChange?.(state);
  };

  let stagedPath: string | null = null;
  let installedSuccessfully = false;

  try {
    // 1. Validate manifest URL scheme & host policy
    emit('fetching_manifest');
    const validatedManifestUrl = validateDownloadUrl(manifestUrl, {
      allowInsecureLocalDev: options.allowInsecureLocalDev,
    });

    // 2. Fetch and strictly parse manifest JSON
    const rawManifest = await options.transport.fetchJson(validatedManifestUrl);
    emit('validating_manifest');
    const manifest = parseSnapshotManifest(rawManifest);

    // 3. Evaluate update policy against active snapshot metadata
    const currentMetadata = await options.installer.getCurrentMetadata();
    const decision = evaluateSnapshotUpdate(currentMetadata, manifest, {
      allowUnverifiedDowngrade: options.allowUnverifiedDowngrade,
      allowVersionDowngrade: options.allowVersionDowngrade,
    });

    if (decision === 'UP_TO_DATE' && currentMetadata) {
      emit('up_to_date');
      return {
        status: 'up_to_date',
        decision,
        manifest,
        metadata: currentMetadata,
      };
    }

    if (decision === 'VERIFICATION_DOWNGRADE_BLOCKED') {
      throw new SnapshotIntegrityError(
        'Blocked installing an unverified snapshot over an already verified snapshot.',
      );
    }

    if (decision === 'INCOMPATIBLE_SCHEMA') {
      throw new SnapshotIntegrityError(
        `Snapshot schema version '${manifest.schema_version}' is incompatible with this app.`,
      );
    }

    // 4. Resolve & validate .sqlite download URL
    const snapshotDownloadUrl = resolveSnapshotDownloadUrl(
      validatedManifestUrl,
      manifest,
      { allowInsecureLocalDev: options.allowInsecureLocalDev },
    );

    // 5. Download to a unique temporary staging path (never touching active DB)
    emit('downloading');
    const downloadedBytes = await options.transport.downloadBytes(snapshotDownloadUrl);
    stagedPath = await options.fileSystem.stageBytesToTempFile(
      downloadedBytes,
      manifest.snapshot_filename,
    );

    // 6. Strict byte-size and SHA-256 verification gate
    emit('verifying_checksum');
    const inspection = await options.fileSystem.inspectStagedFile(stagedPath);

    if (inspection.sizeBytes !== manifest.sqlite_size_bytes) {
      throw new SnapshotIntegrityError(
        `Snapshot size mismatch: expected ${manifest.sqlite_size_bytes} bytes, got ${inspection.sizeBytes} bytes (manifest: ${validatedManifestUrl}, file: ${manifest.snapshot_filename}, dataset: ${manifest.dataset_version_id}, schema: ${manifest.schema_version}).`,
      );
    }

    if (inspection.sha256Hex !== manifest.sqlite_sha256) {
      throw new SnapshotIntegrityError(
        `Snapshot SHA-256 checksum mismatch: expected ${manifest.sqlite_sha256}, got ${inspection.sha256Hex} (manifest: ${validatedManifestUrl}, file: ${manifest.snapshot_filename}, dataset: ${manifest.dataset_version_id}, schema: ${manifest.schema_version}).`,
      );
    }

    // 7. Hand verified staged file to atomic SQLite installer
    emit('installing');
    const installedMetadata = await options.installer.installAtomically(stagedPath);
    installedSuccessfully = true;

    emit('completed');
    return {
      status: 'completed',
      decision,
      manifest,
      metadata: installedMetadata,
    };
  } catch (error) {
    emit('failed');
    throw error;
  } finally {
    // 8. Always clean up staged temp file on any failure
    if (stagedPath !== null && !installedSuccessfully) {
      try {
        await options.fileSystem.deleteStagedFile(stagedPath);
      } catch {
        // Best-effort cleanup; never mask the original verification/network error.
      }
    }
  }
}
