import type { DataIntegrationStatus, StationRecord } from '@/types/transit';

/**
 * Placeholder service boundary for future authoritative transit data sources.
 * No backend calls or synthetic transit data are implemented in this milestone.
 */
export interface TransitDataService {
  readonly status: DataIntegrationStatus;
  listStations(): Promise<readonly StationRecord[]>;
}

export const transitDataService: TransitDataService = {
  status: 'not_connected',
  async listStations(): Promise<readonly StationRecord[]> {
    return [];
  },
};
