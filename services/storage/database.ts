import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';

const DATABASE_NAME = 'delhi_transit.db';

export interface DatabaseStatus {
  initialized: boolean;
  engine: 'expo-sqlite' | 'web-unsupported';
  errorMessage: string | null;
}

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

/**
 * Opens and initializes the local SQLite database for future offline
 * transit datasets and saved commuter journeys.
 */
export async function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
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
  return dbPromise;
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
