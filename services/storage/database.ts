import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';

import {
  parseSnapshotMetaRows,
  REQUIRED_SNAPSHOT_TABLES,
  SnapshotValidationError,
  type SnapshotMetadata,
  type SnapshotState,
} from '@/services/storage/types';

const USER_DATABASE_NAME = 'delhi_transit.db';
const META_ACTIVE_SNAPSHOT_KEY = 'active_transit_snapshot_name';
const META_ACTIVE_SNAPSHOT_DIR_KEY = 'active_transit_snapshot_dir';
const META_ACTIVE_SNAPSHOT_META_JSON_KEY = 'active_transit_snapshot_meta_json';
const META_PREVIOUS_SNAPSHOT_KEY = 'previous_transit_snapshot_name';
const META_BUNDLED_SUPPRESSED_KEY = 'bundled_snapshot_user_removed';

export interface DatabaseStatus {
  initialized: boolean;
  engine: 'expo-sqlite' | 'web-unsupported';
  errorMessage: string | null;
}

export interface SnapshotHandle {
  readonly db: SQLite.SQLiteDatabase;
  readonly databaseName: string;
  readonly directory?: string;
  readonly metadata: SnapshotMetadata;
}

export interface InstallSnapshotOptions {
  /** Directory containing the staged candidate `.sqlite` file (defaults to expo-sqlite defaultDatabaseDirectory). */
  directory?: string;
  /** Delete the staged candidate database if validation fails (default: true). */
  cleanupOnFailure?: boolean;
}

let userDbPromise: Promise<SQLite.SQLiteDatabase> | null = null;
let activeSnapshotHandle: SnapshotHandle | null = null;
let bundledBootstrapAttemptedThisSession = false;
const snapshotChangeListeners = new Set<() => void>();

/**
 * Subscribe to snapshot install/removal updates so UI screens (e.g. Plan and
 * Profile tabs) refresh immediately without restarting the app.
 */
export function subscribeToSnapshotChanges(listener: () => void): () => void {
  snapshotChangeListeners.add(listener);
  return () => {
    snapshotChangeListeners.delete(listener);
  };
}

function notifySnapshotChanged(): void {
  for (const listener of snapshotChangeListeners) {
    try {
      listener();
    } catch {
      // Isolate subscriber errors so all listeners are notified.
    }
  }
}

/**
 * Opens and initializes the user-owned local SQLite database (`delhi_transit.db`)
 * used for app metadata (including the active snapshot pointer) and saved journeys.
 * Kept strictly separate from read-only transit snapshot `.sqlite` bundles.
 */
export async function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (!userDbPromise) {
    userDbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(USER_DATABASE_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS app_meta (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS saved_journeys (
          id TEXT PRIMARY KEY NOT NULL,
          label TEXT NOT NULL,
          origin_station_id TEXT NOT NULL,
          destination_station_id TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
      return db;
    })();
  }
  return userDbPromise;
}

export async function checkDatabaseHealth(): Promise<DatabaseStatus> {
  if (Platform.OS === 'web') {
    return {
      initialized: false,
      engine: 'web-unsupported',
      errorMessage: null,
    };
  }

  try {
    await getDatabase();
    return {
      initialized: true,
      engine: 'expo-sqlite',
      errorMessage: null,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unable to initialize local database.';
    return {
      initialized: false,
      engine: 'expo-sqlite',
      errorMessage: message,
    };
  }
}

async function getAppMetaValue(
  db: SQLite.SQLiteDatabase,
  key: string,
): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM app_meta WHERE key = ?;',
    key,
  );
  return row ? row.value : null;
}

export async function hasActiveSnapshotPointer(
  db?: SQLite.SQLiteDatabase,
): Promise<boolean> {
  const targetDb = db ?? (await getDatabase());
  const activeName = await getAppMetaValue(targetDb, META_ACTIVE_SNAPSHOT_KEY);
  return typeof activeName === 'string' && activeName.length > 0;
}

export async function isBundledBootstrapSuppressed(
  db?: SQLite.SQLiteDatabase,
): Promise<boolean> {
  const targetDb = db ?? (await getDatabase());
  const flag = await getAppMetaValue(targetDb, META_BUNDLED_SUPPRESSED_KEY);
  return flag === '1';
}

function parseCachedSnapshotMetadata(raw: string | null): SnapshotMetadata | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SnapshotMetadata>;
    if (
      typeof parsed?.schemaVersion === 'string' &&
      typeof parsed?.datasetVersionId === 'string' &&
      typeof parsed?.verificationStatus === 'string' &&
      typeof parsed?.graphChecksumSha256 === 'string' &&
      Array.isArray(parsed?.operatorIds) &&
      typeof parsed?.compiledAtUtc === 'string'
    ) {
      return {
        schemaVersion: parsed.schemaVersion,
        datasetVersionId: parsed.datasetVersionId,
        verificationStatus: parsed.verificationStatus,
        graphChecksumSha256: parsed.graphChecksumSha256,
        rulesetChecksumSha256:
          typeof parsed.rulesetChecksumSha256 === 'string'
            ? parsed.rulesetChecksumSha256
            : null,
        operatorIds: parsed.operatorIds,
        compiledAtUtc: parsed.compiledAtUtc,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function validateSnapshotDatabase(
  db: SQLite.SQLiteDatabase,
  options: { readonly runQuickCheck?: boolean } = {},
): Promise<SnapshotMetadata> {
  await db.execAsync('PRAGMA query_only = ON;');

  if (options.runQuickCheck !== false) {
    const quickCheck = await db.getFirstAsync<{ quick_check: string }>(
      'PRAGMA quick_check;',
    );
    if (!quickCheck || quickCheck.quick_check.toLowerCase() !== 'ok') {
      throw new SnapshotValidationError(
        `SQLite PRAGMA quick_check failed: ${quickCheck?.quick_check ?? 'unknown error'}.`,
      );
    }
  }

  const tableRows = await db.getAllAsync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table';",
  );
  const presentTables = new Set(tableRows.map((row) => row.name));
  for (const requiredTable of REQUIRED_SNAPSHOT_TABLES) {
    if (!presentTables.has(requiredTable)) {
      throw new SnapshotValidationError(
        `Snapshot is missing required table '${requiredTable}'.`,
      );
    }
  }

  const metaRows = await db.getAllAsync<{ key: string; value: string }>(
    'SELECT key, value FROM snapshot_meta;',
  );
  return parseSnapshotMetaRows(metaRows);
}

/**
 * Closes any cached read-only snapshot connection.
 */
export async function closeActiveSnapshot(): Promise<void> {
  if (activeSnapshotHandle) {
    const handleToClose = activeSnapshotHandle;
    activeSnapshotHandle = null;
    try {
      await handleToClose.db.closeAsync();
    } catch {
      // Ignore close errors during teardown/swap.
    }
  }
}

/**
 * Opens the currently active offline transit snapshot in read-only mode
 * (`PRAGMA query_only = ON`), validating `snapshot_meta` (`schema_version === "1.0.0"`).
 * Returns `null` when no snapshot has been installed on-device yet.
 */
export async function getActiveSnapshotHandle(): Promise<SnapshotHandle | null> {
  if (Platform.OS === 'web') {
    return null;
  }

  if (activeSnapshotHandle) {
    return activeSnapshotHandle;
  }

  const userDb = await getDatabase();
  let activeName = await getAppMetaValue(userDb, META_ACTIVE_SNAPSHOT_KEY);

  if (!bundledBootstrapAttemptedThisSession) {
    bundledBootstrapAttemptedThisSession = true;
    try {
      const { ensureBundledSnapshotInstalled } = await import(
        '@/services/storage/bundledSnapshotBootstrap'
      );
      await ensureBundledSnapshotInstalled();
      activeName = await getAppMetaValue(userDb, META_ACTIVE_SNAPSHOT_KEY);
    } catch {
      // Diagnostic status/error is recorded inside bundledSnapshotBootstrap.ts.
    }
  }

  if (!activeName) {
    return null;
  }

  const activeDir = await getAppMetaValue(userDb, META_ACTIVE_SNAPSHOT_DIR_KEY);
  const snapshotDb = await SQLite.openDatabaseAsync(
    activeName,
    { useNewConnection: true },
    activeDir ?? undefined,
  );

  try {
    // Skip redundant full-file PRAGMA quick_check on normal cold-start opens;
    // candidates are verified with quick_check + SHA-256 at install time.
    const metadata = await validateSnapshotDatabase(snapshotDb, {
      runQuickCheck: false,
    });
    activeSnapshotHandle = {
      db: snapshotDb,
      databaseName: activeName,
      directory: activeDir ?? undefined,
      metadata,
    };
    await userDb
      .runAsync(
        'INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?);',
        META_ACTIVE_SNAPSHOT_META_JSON_KEY,
        JSON.stringify(metadata),
      )
      .catch(() => undefined);
    return activeSnapshotHandle;
  } catch (error) {
    try {
      await snapshotDb.closeAsync();
    } catch {
      // Ignore close error after validation failure.
    }
    throw error;
  }
}

/**
 * Reads `SnapshotMetadata` from the currently pointed snapshot database without
 * going through `ensureBundledSnapshotInstalled` (safe for bootstrap auto-upgrade checks).
 */
export async function readInstalledSnapshotMetadata(): Promise<SnapshotMetadata | null> {
  if (Platform.OS === 'web') {
    return null;
  }
  if (activeSnapshotHandle) {
    return activeSnapshotHandle.metadata;
  }
  const userDb = await getDatabase();
  const activeName = await getAppMetaValue(userDb, META_ACTIVE_SNAPSHOT_KEY);
  if (!activeName) {
    return null;
  }
  const cachedMeta = parseCachedSnapshotMetadata(
    await getAppMetaValue(userDb, META_ACTIVE_SNAPSHOT_META_JSON_KEY),
  );
  if (cachedMeta) {
    return cachedMeta;
  }
  const activeDir = await getAppMetaValue(userDb, META_ACTIVE_SNAPSHOT_DIR_KEY);
  let snapshotDb: SQLite.SQLiteDatabase | null = null;
  try {
    snapshotDb = await SQLite.openDatabaseAsync(
      activeName,
      { useNewConnection: true },
      activeDir ?? undefined,
    );
    const meta = await validateSnapshotDatabase(snapshotDb, {
      runQuickCheck: false,
    });
    await userDb
      .runAsync(
        'INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?);',
        META_ACTIVE_SNAPSHOT_META_JSON_KEY,
        JSON.stringify(meta),
      )
      .catch(() => undefined);
    return meta;
  } catch {
    return null;
  } finally {
    if (snapshotDb) {
      await snapshotDb.closeAsync().catch(() => undefined);
    }
  }
}

/**
 * Safely inspects the active offline snapshot status for UI rendering.
 * Never throws; returns a typed `SnapshotState` (`ready`, `no_snapshot`, or `error`).
 */
export async function getActiveSnapshotState(): Promise<SnapshotState> {
  if (Platform.OS === 'web') {
    return {
      status: 'no_snapshot',
      reason: 'Offline SQLite transit snapshots are supported on Android and iOS devices.',
    };
  }

  try {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return {
        status: 'no_snapshot',
        reason: 'No offline transit snapshot is installed on this device yet.',
      };
    }
    return {
      status: 'ready',
      databaseName: handle.databaseName,
      metadata: handle.metadata,
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'Unable to validate the installed offline transit snapshot.';
    return {
      status: 'error',
      errorMessage: message,
    };
  }
}

/**
 * Validates a staged candidate `.sqlite` snapshot (`PRAGMA quick_check`, required
 * Milestone 10A tables, and `snapshot_meta` schema version `1.0.0`) before
 * atomically swapping the active snapshot pointer inside `delhi_transit.db`.
 *
 * On any validation failure, cleans up the candidate database file and leaves
 * the previously active snapshot untouched.
 */
export async function installSnapshotAtomically(
  candidateDatabaseName: string,
  options: InstallSnapshotOptions = {},
): Promise<SnapshotMetadata> {
  if (Platform.OS === 'web') {
    throw new SnapshotValidationError(
      'Offline SQLite snapshot installation is not supported on web.',
    );
  }

  const { directory, cleanupOnFailure = true } = options;
  const candidateDb = await SQLite.openDatabaseAsync(
    candidateDatabaseName,
    { useNewConnection: true },
    directory,
  );

  let validatedMetadata: SnapshotMetadata;
  try {
    validatedMetadata = await validateSnapshotDatabase(candidateDb);
  } catch (error) {
    try {
      await candidateDb.closeAsync();
    } catch {
      // Ignore close errors during rollback.
    }
    if (cleanupOnFailure) {
      try {
        await SQLite.deleteDatabaseAsync(candidateDatabaseName, directory);
      } catch {
        // Ignore cleanup errors if file was never materialized.
      }
    }
    throw error;
  }

  await candidateDb.closeAsync();

  const userDb = await getDatabase();
  const previousActive = await getAppMetaValue(userDb, META_ACTIVE_SNAPSHOT_KEY);

  await userDb.withTransactionAsync(async () => {
    if (previousActive && previousActive !== candidateDatabaseName) {
      await userDb.runAsync(
        'INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?);',
        META_PREVIOUS_SNAPSHOT_KEY,
        previousActive,
      );
    }

    await userDb.runAsync(
      'INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?);',
      META_ACTIVE_SNAPSHOT_KEY,
      candidateDatabaseName,
    );

    await userDb.runAsync(
      'INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?);',
      META_ACTIVE_SNAPSHOT_META_JSON_KEY,
      JSON.stringify(validatedMetadata),
    );

    if (directory) {
      await userDb.runAsync(
        'INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?);',
        META_ACTIVE_SNAPSHOT_DIR_KEY,
        directory,
      );
    } else {
      await userDb.runAsync(
        'DELETE FROM app_meta WHERE key = ?;',
        META_ACTIVE_SNAPSHOT_DIR_KEY,
      );
    }

    await userDb.runAsync(
      'DELETE FROM app_meta WHERE key = ?;',
      META_BUNDLED_SUPPRESSED_KEY,
    );
  });

  // Invalidate cached handle so the next query opens the newly activated snapshot.
  await closeActiveSnapshot();
  notifySnapshotChanged();
  return validatedMetadata;
}

/**
 * Cleanly closes and removes the currently active offline snapshot so the app
 * returns to the `no_snapshot` state without touching user-owned `saved_journeys`.
 */
export async function removeActiveSnapshot(): Promise<void> {
  if (Platform.OS === 'web') {
    return;
  }

  await closeActiveSnapshot();

  const userDb = await getDatabase();
  const activeName = await getAppMetaValue(userDb, META_ACTIVE_SNAPSHOT_KEY);
  const activeDir = await getAppMetaValue(userDb, META_ACTIVE_SNAPSHOT_DIR_KEY);

  await userDb.withTransactionAsync(async () => {
    await userDb.runAsync(
      'DELETE FROM app_meta WHERE key IN (?, ?, ?);',
      META_ACTIVE_SNAPSHOT_KEY,
      META_ACTIVE_SNAPSHOT_DIR_KEY,
      META_ACTIVE_SNAPSHOT_META_JSON_KEY,
    );
    await userDb.runAsync(
      'INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?);',
      META_BUNDLED_SUPPRESSED_KEY,
      '1',
    );
  });

  if (activeName) {
    try {
      await SQLite.deleteDatabaseAsync(activeName, activeDir ?? undefined);
    } catch {
      // Ignore if file was already removed externally.
    }
  }

  notifySnapshotChanged();
}
