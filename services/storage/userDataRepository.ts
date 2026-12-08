import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';

import type { RoutePreference } from '@/services/routing/types';
import {
  buildSavedJourneyId,
  createInMemoryUserDataRepository,
  notifyUserDataChanged,
  subscribeToUserDataChanges,
  USER_DATA_DATABASE_NAME,
  USER_DATA_SCHEMA_VERSION,
  validateFavoriteStationInput,
  validateSaveJourneyInput,
  type FavoriteStationInput,
  type FavoriteStationRecord,
  type SavedJourneyRecord,
  type SaveJourneyInput,
  type UserDataRepository,
} from '@/services/storage/userDataTypes';

export { createInMemoryUserDataRepository, subscribeToUserDataChanges };

interface SavedJourneyRow {
  id: string;
  origin_station_id: string;
  origin_station_name: string;
  destination_station_id: string;
  destination_station_name: string;
  preference: RoutePreference;
  label: string | null;
  created_at_utc: string;
  last_used_at_utc: string;
}

interface FavoriteStationRow {
  station_id: string;
  station_name: string;
  operator_id: string | null;
  created_at_utc: string;
}

let userDataDbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

/**
 * Opens and initializes the dedicated read-write user persistence database
 * (`delhi_transit_user.sqlite`), strictly isolated from the read-only transit
 * snapshot `.sqlite` file so snapshot swaps or removals never wipe user bookmarks.
 */
async function getUserDataDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (!userDataDbPromise) {
    userDataDbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(USER_DATA_DATABASE_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS user_meta (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS saved_journeys (
          id TEXT PRIMARY KEY NOT NULL,
          origin_station_id TEXT NOT NULL,
          origin_station_name TEXT NOT NULL,
          destination_station_id TEXT NOT NULL,
          destination_station_name TEXT NOT NULL,
          preference TEXT NOT NULL,
          label TEXT,
          created_at_utc TEXT NOT NULL,
          last_used_at_utc TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS favorite_stations (
          station_id TEXT PRIMARY KEY NOT NULL,
          station_name TEXT NOT NULL,
          operator_id TEXT,
          created_at_utc TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_saved_journeys_last_used
          ON saved_journeys (last_used_at_utc DESC);
        CREATE INDEX IF NOT EXISTS idx_favorite_stations_created
          ON favorite_stations (created_at_utc DESC);
      `);

      await db.runAsync(
        'INSERT OR REPLACE INTO user_meta (key, value) VALUES (?, ?);',
        'schema_version',
        String(USER_DATA_SCHEMA_VERSION),
      );
      return db;
    })();
  }
  return userDataDbPromise;
}

function mapSavedJourneyRow(row: SavedJourneyRow): SavedJourneyRecord {
  return {
    id: row.id,
    originStationId: row.origin_station_id,
    originStationName: row.origin_station_name,
    destinationStationId: row.destination_station_id,
    destinationStationName: row.destination_station_name,
    preference: row.preference,
    label: row.label,
    createdAtUtc: row.created_at_utc,
    lastUsedAtUtc: row.last_used_at_utc,
  };
}

function mapFavoriteStationRow(row: FavoriteStationRow): FavoriteStationRecord {
  return {
    stationId: row.station_id,
    stationName: row.station_name,
    operatorId: row.operator_id,
    createdAtUtc: row.created_at_utc,
  };
}

const webFallbackRepo = createInMemoryUserDataRepository();

class ExpoSqliteUserDataRepository implements UserDataRepository {
  async listSavedJourneys(): Promise<SavedJourneyRecord[]> {
    if (Platform.OS === 'web') {
      return webFallbackRepo.listSavedJourneys();
    }
    const db = await getUserDataDatabase();
    const rows = await db.getAllAsync<SavedJourneyRow>(
      `SELECT id, origin_station_id, origin_station_name,
              destination_station_id, destination_station_name,
              preference, label, created_at_utc, last_used_at_utc
       FROM saved_journeys
       ORDER BY last_used_at_utc DESC, id ASC;`,
    );
    return rows.map(mapSavedJourneyRow);
  }

  async saveJourney(input: SaveJourneyInput): Promise<SavedJourneyRecord> {
    if (Platform.OS === 'web') {
      return webFallbackRepo.saveJourney(input);
    }
    const clean = validateSaveJourneyInput(input);
    const db = await getUserDataDatabase();
    const nowUtc = new Date().toISOString();

    const existing = await db.getFirstAsync<{
      created_at_utc: string;
      label: string | null;
    }>(
      'SELECT created_at_utc, label FROM saved_journeys WHERE id = ?;',
      clean.id,
    );

    const createdAtUtc = existing?.created_at_utc ?? nowUtc;
    const label = clean.label ?? existing?.label ?? null;

    await db.runAsync(
      `INSERT INTO saved_journeys (
         id, origin_station_id, origin_station_name,
         destination_station_id, destination_station_name,
         preference, label, created_at_utc, last_used_at_utc
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         origin_station_name = excluded.origin_station_name,
         destination_station_name = excluded.destination_station_name,
         label = excluded.label,
         last_used_at_utc = excluded.last_used_at_utc;`,
      clean.id,
      clean.originStationId,
      clean.originStationName,
      clean.destinationStationId,
      clean.destinationStationName,
      clean.preference,
      label,
      createdAtUtc,
      nowUtc,
    );

    notifyUserDataChanged();
    return {
      id: clean.id,
      originStationId: clean.originStationId,
      originStationName: clean.originStationName,
      destinationStationId: clean.destinationStationId,
      destinationStationName: clean.destinationStationName,
      preference: clean.preference,
      label,
      createdAtUtc,
      lastUsedAtUtc: nowUtc,
    };
  }

  async removeSavedJourney(id: string): Promise<void> {
    if (Platform.OS === 'web') {
      return webFallbackRepo.removeSavedJourney(id);
    }
    const db = await getUserDataDatabase();
    await db.runAsync('DELETE FROM saved_journeys WHERE id = ?;', id);
    notifyUserDataChanged();
  }

  async touchSavedJourney(id: string): Promise<void> {
    if (Platform.OS === 'web') {
      return webFallbackRepo.touchSavedJourney(id);
    }
    const db = await getUserDataDatabase();
    const nowUtc = new Date().toISOString();
    await db.runAsync(
      'UPDATE saved_journeys SET last_used_at_utc = ? WHERE id = ?;',
      nowUtc,
      id,
    );
    notifyUserDataChanged();
  }

  async isJourneySaved(
    originStationId: string,
    destinationStationId: string,
    preference: RoutePreference,
  ): Promise<boolean> {
    if (Platform.OS === 'web') {
      return webFallbackRepo.isJourneySaved(
        originStationId,
        destinationStationId,
        preference,
      );
    }
    const id = buildSavedJourneyId(
      originStationId,
      destinationStationId,
      preference,
    );
    const db = await getUserDataDatabase();
    const row = await db.getFirstAsync<{ id: string }>(
      'SELECT id FROM saved_journeys WHERE id = ?;',
      id,
    );
    return row !== null;
  }

  async listFavoriteStations(): Promise<FavoriteStationRecord[]> {
    if (Platform.OS === 'web') {
      return webFallbackRepo.listFavoriteStations();
    }
    const db = await getUserDataDatabase();
    const rows = await db.getAllAsync<FavoriteStationRow>(
      `SELECT station_id, station_name, operator_id, created_at_utc
       FROM favorite_stations
       ORDER BY created_at_utc DESC, station_id ASC;`,
    );
    return rows.map(mapFavoriteStationRow);
  }

  async toggleFavoriteStation(
    input: FavoriteStationInput,
  ): Promise<{ readonly isFavorite: boolean }> {
    if (Platform.OS === 'web') {
      return webFallbackRepo.toggleFavoriteStation(input);
    }
    const clean = validateFavoriteStationInput(input);
    const db = await getUserDataDatabase();
    const existing = await db.getFirstAsync<{ station_id: string }>(
      'SELECT station_id FROM favorite_stations WHERE station_id = ?;',
      clean.stationId,
    );

    if (existing) {
      await db.runAsync(
        'DELETE FROM favorite_stations WHERE station_id = ?;',
        clean.stationId,
      );
      notifyUserDataChanged();
      return { isFavorite: false };
    }

    const nowUtc = new Date().toISOString();
    await db.runAsync(
      `INSERT INTO favorite_stations (station_id, station_name, operator_id, created_at_utc)
       VALUES (?, ?, ?, ?);`,
      clean.stationId,
      clean.stationName,
      clean.operatorId,
      nowUtc,
    );
    notifyUserDataChanged();
    return { isFavorite: true };
  }

  async isStationFavorite(stationId: string): Promise<boolean> {
    if (Platform.OS === 'web') {
      return webFallbackRepo.isStationFavorite(stationId);
    }
    const db = await getUserDataDatabase();
    const row = await db.getFirstAsync<{ station_id: string }>(
      'SELECT station_id FROM favorite_stations WHERE station_id = ?;',
      stationId.trim(),
    );
    return row !== null;
  }

  async getUserSetting(key: string): Promise<string | null> {
    if (Platform.OS === 'web') {
      return webFallbackRepo.getUserSetting(key);
    }
    const cleanKey = key.trim();
    if (!cleanKey) return null;
    const db = await getUserDataDatabase();
    const row = await db.getFirstAsync<{ value: string }>(
      'SELECT value FROM user_meta WHERE key = ?;',
      `setting:${cleanKey}`,
    );
    return row?.value ?? null;
  }

  async setUserSetting(key: string, value: string | null): Promise<void> {
    if (Platform.OS === 'web') {
      return webFallbackRepo.setUserSetting(key, value);
    }
    const cleanKey = key.trim();
    if (!cleanKey) {
      return;
    }
    const db = await getUserDataDatabase();
    const storageKey = `setting:${cleanKey}`;
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed) {
      await db.runAsync('DELETE FROM user_meta WHERE key = ?;', storageKey);
    } else {
      await db.runAsync(
        'INSERT OR REPLACE INTO user_meta (key, value) VALUES (?, ?);',
        storageKey,
        trimmed,
      );
    }
    notifyUserDataChanged();
  }
}

export const expoUserDataRepository: UserDataRepository =
  new ExpoSqliteUserDataRepository();
