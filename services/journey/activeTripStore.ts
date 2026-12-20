/**
 * Lightweight pub/sub store for a minimized active Live Guidance trip so the
 * floating glass dock can surface a tappable "Active Trip" pill above the nav bar.
 */

export interface ActiveTripSummary {
  readonly originStationId: string;
  readonly destinationStationId: string;
  readonly preference: string;
  readonly routeId?: string;
  readonly nextStopName: string;
  readonly remainingStops: number;
  readonly lineColor: string;
}

type Listener = (trip: ActiveTripSummary | null) => void;

let currentTrip: ActiveTripSummary | null = null;
const listeners = new Set<Listener>();

function emit(): void {
  for (const listener of listeners) {
    listener(currentTrip);
  }
}

export function getActiveTrip(): ActiveTripSummary | null {
  return currentTrip;
}

export function setActiveTrip(trip: ActiveTripSummary | null): void {
  currentTrip = trip;
  emit();
}

export function clearActiveTrip(): void {
  if (currentTrip === null) return;
  currentTrip = null;
  emit();
}

export function subscribeToActiveTrip(listener: Listener): () => void {
  listeners.add(listener);
  listener(currentTrip);
  return () => {
    listeners.delete(listener);
  };
}
