/**
 * Pure TypeScript contracts, validation helpers, pub/sub notification hub, and
 * in-memory implementation for offline user persistence (`delhi_transit_user.sqlite`).
 *
 * Kept free of React Native / Expo imports so domain logic and unit tests run
 * directly in Node.js CI.
 */

import type { RoutePreference } from '../routing/types';

export const USER_DATA_SCHEMA_VERSION = 1 as const;
export const USER_DATA_DATABASE_NAME = 'delhi_transit_user.sqlite' as const;

const VALID_PREFERENCES: ReadonlySet<string> = new Set([
  'FASTEST',
  'CHEAPEST',
  'FEWEST_CHANGES',
  'LEAST_WALK',
]);

export interface SavedJourneyRecord {
  readonly id: string;
  readonly originStationId: string;
  readonly originStationName: string;
  readonly destinationStationId: string;
  readonly destinationStationName: string;
  readonly preference: RoutePreference;
  readonly label: string | null;
  readonly createdAtUtc: string;
  readonly lastUsedAtUtc: string;
}

export interface SaveJourneyInput {
  readonly originStationId: string;
  readonly originStationName: string;
  readonly destinationStationId: string;
  readonly destinationStationName: string;
  readonly preference: RoutePreference;
  readonly label?: string | null;
}

export interface FavoriteStationRecord {
  readonly stationId: string;
  readonly stationName: string;
  readonly operatorId: string | null;
  readonly createdAtUtc: string;
}

export interface FavoriteStationInput {
  readonly stationId: string;
  readonly stationName: string;
  readonly operatorId?: string | null;
}

export interface UserDataRepository {
  listSavedJourneys(): Promise<SavedJourneyRecord[]>;
  saveJourney(input: SaveJourneyInput): Promise<SavedJourneyRecord>;
  removeSavedJourney(id: string): Promise<void>;
  touchSavedJourney(id: string): Promise<void>;
  isJourneySaved(
    originStationId: string,
    destinationStationId: string,
    preference: RoutePreference,
  ): Promise<boolean>;
  listFavoriteStations(): Promise<FavoriteStationRecord[]>;
  toggleFavoriteStation(
    input: FavoriteStationInput,
  ): Promise<{ readonly isFavorite: boolean }>;
  isStationFavorite(stationId: string): Promise<boolean>;
  getUserSetting(key: string): Promise<string | null>;
  setUserSetting(key: string, value: string | null): Promise<void>;
}

export class UserDataValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserDataValidationError';
  }
}

export function buildSavedJourneyId(
  originStationId: string,
  destinationStationId: string,
  preference: RoutePreference,
): string {
  return `${originStationId.trim()}__${destinationStationId.trim()}__${preference}`;
}

export function validateSaveJourneyInput(input: SaveJourneyInput): {
  readonly id: string;
  readonly originStationId: string;
  readonly originStationName: string;
  readonly destinationStationId: string;
  readonly destinationStationName: string;
  readonly preference: RoutePreference;
  readonly label: string | null;
} {
  const originStationId = input.originStationId.trim();
  const originStationName = input.originStationName.trim();
  const destinationStationId = input.destinationStationId.trim();
  const destinationStationName = input.destinationStationName.trim();

  if (!originStationId) {
    throw new UserDataValidationError('originStationId must be non-empty.');
  }
  if (!originStationName) {
    throw new UserDataValidationError('originStationName must be non-empty.');
  }
  if (!destinationStationId) {
    throw new UserDataValidationError('destinationStationId must be non-empty.');
  }
  if (!destinationStationName) {
    throw new UserDataValidationError('destinationStationName must be non-empty.');
  }
  if (originStationId === destinationStationId) {
    throw new UserDataValidationError(
      'Origin and destination stations must be different.',
    );
  }
  if (!VALID_PREFERENCES.has(input.preference)) {
    throw new UserDataValidationError(
      `Unsupported route preference '${String(input.preference)}'.`,
    );
  }

  const label =
    typeof input.label === 'string' && input.label.trim().length > 0
      ? input.label.trim()
      : null;

  return {
    id: buildSavedJourneyId(
      originStationId,
      destinationStationId,
      input.preference,
    ),
    originStationId,
    originStationName,
    destinationStationId,
    destinationStationName,
    preference: input.preference,
    label,
  };
}

export function validateFavoriteStationInput(input: FavoriteStationInput): {
  readonly stationId: string;
  readonly stationName: string;
  readonly operatorId: string | null;
} {
  const stationId = input.stationId.trim();
  const stationName = input.stationName.trim();
  if (!stationId) {
    throw new UserDataValidationError('stationId must be non-empty.');
  }
  if (!stationName) {
    throw new UserDataValidationError('stationName must be non-empty.');
  }
  const operatorId =
    typeof input.operatorId === 'string' && input.operatorId.trim().length > 0
      ? input.operatorId.trim()
      : null;

  return { stationId, stationName, operatorId };
}

// ---------------------------------------------------------------------------
// Pub/Sub Change Notification Hub
// ---------------------------------------------------------------------------

const userDataListeners = new Set<() => void>();

export function subscribeToUserDataChanges(listener: () => void): () => void {
  userDataListeners.add(listener);
  return () => {
    userDataListeners.delete(listener);
  };
}

export function notifyUserDataChanged(): void {
  for (const listener of userDataListeners) {
    try {
      listener();
    } catch {
      // Isolate subscriber errors.
    }
  }
}

// ---------------------------------------------------------------------------
// Pure-TS In-Memory Implementation (for Node CI unit tests)
// ---------------------------------------------------------------------------

export function createInMemoryUserDataRepository(options?: {
  readonly now?: () => string;
  readonly emitGlobalChange?: boolean;
}): UserDataRepository {
  const now = options?.now ?? (() => new Date().toISOString());
  const emitGlobal = options?.emitGlobalChange ?? true;
  const journeys = new Map<string, SavedJourneyRecord>();
  const favorites = new Map<string, FavoriteStationRecord>();
  const settings = new Map<string, string>();

  const emit = () => {
    if (emitGlobal) {
      notifyUserDataChanged();
    }
  };

  return {
    async listSavedJourneys(): Promise<SavedJourneyRecord[]> {
      return [...journeys.values()].sort((a, b) => {
        if (a.lastUsedAtUtc > b.lastUsedAtUtc) return -1;
        if (a.lastUsedAtUtc < b.lastUsedAtUtc) return 1;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
    },

    async saveJourney(input: SaveJourneyInput): Promise<SavedJourneyRecord> {
      const clean = validateSaveJourneyInput(input);
      const timestamp = now();
      const existing = journeys.get(clean.id);

      const record: SavedJourneyRecord = {
        id: clean.id,
        originStationId: clean.originStationId,
        originStationName: clean.originStationName,
        destinationStationId: clean.destinationStationId,
        destinationStationName: clean.destinationStationName,
        preference: clean.preference,
        label: clean.label ?? existing?.label ?? null,
        createdAtUtc: existing?.createdAtUtc ?? timestamp,
        lastUsedAtUtc: timestamp,
      };
      journeys.set(clean.id, record);
      emit();
      return record;
    },

    async removeSavedJourney(id: string): Promise<void> {
      if (journeys.delete(id)) {
        emit();
      }
    },

    async touchSavedJourney(id: string): Promise<void> {
      const existing = journeys.get(id);
      if (!existing) return;
      journeys.set(id, {
        ...existing,
        lastUsedAtUtc: now(),
      });
      emit();
    },

    async isJourneySaved(
      originStationId: string,
      destinationStationId: string,
      preference: RoutePreference,
    ): Promise<boolean> {
      const id = buildSavedJourneyId(
        originStationId,
        destinationStationId,
        preference,
      );
      return journeys.has(id);
    },

    async listFavoriteStations(): Promise<FavoriteStationRecord[]> {
      return [...favorites.values()].sort((a, b) => {
        if (a.createdAtUtc > b.createdAtUtc) return -1;
        if (a.createdAtUtc < b.createdAtUtc) return 1;
        return a.stationId < b.stationId ? -1 : a.stationId > b.stationId ? 1 : 0;
      });
    },

    async toggleFavoriteStation(
      input: FavoriteStationInput,
    ): Promise<{ readonly isFavorite: boolean }> {
      const clean = validateFavoriteStationInput(input);
      if (favorites.has(clean.stationId)) {
        favorites.delete(clean.stationId);
        emit();
        return { isFavorite: false };
      }
      favorites.set(clean.stationId, {
        stationId: clean.stationId,
        stationName: clean.stationName,
        operatorId: clean.operatorId,
        createdAtUtc: now(),
      });
      emit();
      return { isFavorite: true };
    },

    async isStationFavorite(stationId: string): Promise<boolean> {
      return favorites.has(stationId.trim());
    },

    async getUserSetting(key: string): Promise<string | null> {
      const cleanKey = key.trim();
      if (!cleanKey) return null;
      return settings.get(cleanKey) ?? null;
    },

    async setUserSetting(key: string, value: string | null): Promise<void> {
      const cleanKey = key.trim();
      if (!cleanKey) {
        throw new UserDataValidationError('Setting key must be non-empty.');
      }
      const trimmed = typeof value === 'string' ? value.trim() : '';
      if (!trimmed) {
        if (settings.delete(cleanKey)) {
          emit();
        }
        return;
      }
      settings.set(cleanKey, trimmed);
      emit();
    },
  };
}
