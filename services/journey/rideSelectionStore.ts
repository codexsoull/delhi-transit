/**
 * Pure TypeScript shared Ride selection state connecting the interactive Map
 * ("Set as From" / "Set as To") cleanly to the Ride (Home) tab.
 */

import type { OfflineStationRecord } from '../storage/types';

export interface RideSelectionState {
  readonly origin: OfflineStationRecord | null;
  readonly destination: OfflineStationRecord | null;
  readonly originTouchedByUser: boolean;
  readonly pendingAutoRoute: boolean;
}

type Listener = (state: RideSelectionState) => void;

let state: RideSelectionState = {
  origin: null,
  destination: null,
  originTouchedByUser: false,
  pendingAutoRoute: false,
};

const listeners = new Set<Listener>();

function update(next: RideSelectionState): void {
  state = next;
  for (const l of listeners) {
    l(state);
  }
}

export function getRideSelectionState(): RideSelectionState {
  return state;
}

export function subscribeToRideSelection(listener: Listener): () => void {
  listeners.add(listener);
  listener(state);
  return () => {
    listeners.delete(listener);
  };
}

export function setRideOrigin(
  station: OfflineStationRecord | null,
  options?: { readonly touchedByUser?: boolean; readonly autoRoute?: boolean },
): void {
  const touched = options?.touchedByUser ?? true;
  const shouldAuto =
    options?.autoRoute === true &&
    station !== null &&
    state.destination !== null &&
    station.stationId !== state.destination.stationId;
  update({
    ...state,
    origin: station,
    originTouchedByUser: touched,
    pendingAutoRoute: shouldAuto ? true : state.pendingAutoRoute,
  });
}

export function setRideDestination(
  station: OfflineStationRecord | null,
  options?: { readonly autoRoute?: boolean },
): void {
  const shouldAuto =
    options?.autoRoute === true &&
    station !== null &&
    state.origin !== null &&
    state.origin.stationId !== station.stationId;
  update({
    ...state,
    destination: station,
    pendingAutoRoute: shouldAuto ? true : state.pendingAutoRoute,
  });
}

export function swapRideStations(): void {
  update({
    ...state,
    origin: state.destination,
    destination: state.origin,
    originTouchedByUser: true,
    pendingAutoRoute: false,
  });
}

export function consumePendingAutoRoute(): {
  readonly origin: OfflineStationRecord;
  readonly destination: OfflineStationRecord;
} | null {
  if (!state.pendingAutoRoute || !state.origin || !state.destination) {
    return null;
  }
  if (state.origin.stationId === state.destination.stationId) {
    update({ ...state, pendingAutoRoute: false });
    return null;
  }
  const pair = { origin: state.origin, destination: state.destination };
  update({ ...state, pendingAutoRoute: false });
  return pair;
}

export function resetRideSelectionForTests(): void {
  state = {
    origin: null,
    destination: null,
    originTouchedByUser: false,
    pendingAutoRoute: false,
  };
  listeners.clear();
}
