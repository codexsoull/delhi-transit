import * as Haptics from 'expo-haptics';

/**
 * Safe tactile micro-interaction helpers. Always fail silently on
 * simulators, web, unsupported Android hardware, or test environments.
 */
export function impactLight(): void {
  try {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
      () => undefined,
    );
  } catch {
    // Ignore on unsupported runtimes.
  }
}

export function selectionTick(): void {
  try {
    void Haptics.selectionAsync().catch(() => undefined);
  } catch {
    // Ignore on unsupported runtimes.
  }
}
