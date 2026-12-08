/**
 * Pure TypeScript unit test suite for Milestone 12A Saved Journeys & Favorite
 * Stations user persistence (`services/storage/userDataTypes.ts`).
 *
 * Strictly uses synthetic (`SYNTH_*`) station IDs and `createInMemoryUserDataRepository()`.
 */

import {
  buildSavedJourneyId,
  createInMemoryUserDataRepository,
  subscribeToUserDataChanges,
  UserDataValidationError,
} from '../storage/userDataTypes';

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

const tests: { readonly name: string; readonly fn: () => Promise<void> }[] = [];

function registerTest(name: string, fn: () => Promise<void>): void {
  tests.push({ name, fn });
}

registerTest('Save journey, idempotent upsert, and lastUsedAtUtc DESC ordering', async () => {
  let tick = 1;
  const repo = createInMemoryUserDataRepository({
    now: () => `2026-12-06T12:00:0${tick++}Z`,
    emitGlobalChange: false,
  });

  const first = await repo.saveJourney({
    originStationId: 'SYNTH_STN_A',
    originStationName: 'Synth Alpha',
    destinationStationId: 'SYNTH_STN_B',
    destinationStationName: 'Synth Beta',
    preference: 'FASTEST',
    label: 'Work',
  });
  assertEqual(
    first.id,
    buildSavedJourneyId('SYNTH_STN_A', 'SYNTH_STN_B', 'FASTEST'),
    'deterministic saved journey id',
  );
  assertEqual(first.createdAtUtc, '2026-12-06T12:00:01Z', 'createdAtUtc');

  const second = await repo.saveJourney({
    originStationId: 'SYNTH_STN_C',
    originStationName: 'Synth Central',
    destinationStationId: 'SYNTH_STN_D',
    destinationStationName: 'Synth Delta',
    preference: 'FEWEST_CHANGES',
  });

  // Upserting first journey updates lastUsedAtUtc without duplicating
  const upserted = await repo.saveJourney({
    originStationId: 'SYNTH_STN_A',
    originStationName: 'Synth Alpha',
    destinationStationId: 'SYNTH_STN_B',
    destinationStationName: 'Synth Beta',
    preference: 'FASTEST',
  });
  assertEqual(upserted.createdAtUtc, '2026-12-06T12:00:01Z', 'preserves createdAtUtc');
  assertEqual(upserted.lastUsedAtUtc, '2026-12-06T12:00:03Z', 'updates lastUsedAtUtc');
  assertEqual(upserted.label, 'Work', 'preserves existing label when omitted');

  const listed = await repo.listSavedJourneys();
  assertEqual(listed.length, 2, 'idempotent upsert avoids duplicates');
  assertEqual(listed[0]!.id, first.id, 'most recently used appears first');
  assertEqual(listed[1]!.id, second.id, 'older entry appears second');

  // Touching second moves it to the top
  await repo.touchSavedJourney(second.id);
  const afterTouch = await repo.listSavedJourneys();
  assertEqual(afterTouch[0]!.id, second.id, 'touched journey moves to top');
});

registerTest('Rejects invalid journey inputs (same origin/dest, empty IDs/names)', async () => {
  const repo = createInMemoryUserDataRepository({ emitGlobalChange: false });

  await assertThrowsAsync(
    () =>
      repo.saveJourney({
        originStationId: 'SYNTH_STN_A',
        originStationName: 'Synth Alpha',
        destinationStationId: 'SYNTH_STN_A',
        destinationStationName: 'Synth Alpha',
        preference: 'FASTEST',
      }),
    UserDataValidationError,
    'same origin and destination rejected',
  );

  await assertThrowsAsync(
    () =>
      repo.saveJourney({
        originStationId: '   ',
        originStationName: 'Synth Alpha',
        destinationStationId: 'SYNTH_STN_B',
        destinationStationName: 'Synth Beta',
        preference: 'FASTEST',
      }),
    UserDataValidationError,
    'empty originStationId rejected',
  );

  await assertThrowsAsync(
    () =>
      repo.saveJourney({
        originStationId: 'SYNTH_STN_A',
        originStationName: 'Synth Alpha',
        destinationStationId: 'SYNTH_STN_B',
        destinationStationName: '',
        preference: 'LEAST_WALK',
      }),
    UserDataValidationError,
    'empty destinationStationName rejected',
  );
});

registerTest('Remove saved journey flips isJourneySaved cleanly', async () => {
  const repo = createInMemoryUserDataRepository({ emitGlobalChange: false });
  const saved = await repo.saveJourney({
    originStationId: 'SYNTH_STN_A',
    originStationName: 'Synth Alpha',
    destinationStationId: 'SYNTH_STN_B',
    destinationStationName: 'Synth Beta',
    preference: 'LEAST_WALK',
  });

  assert(
    await repo.isJourneySaved('SYNTH_STN_A', 'SYNTH_STN_B', 'LEAST_WALK'),
    'saved journey returns true',
  );
  assert(
    !(await repo.isJourneySaved('SYNTH_STN_A', 'SYNTH_STN_B', 'FASTEST')),
    'different preference returns false',
  );

  await repo.removeSavedJourney(saved.id);
  assert(
    !(await repo.isJourneySaved('SYNTH_STN_A', 'SYNTH_STN_B', 'LEAST_WALK')),
    'removed journey returns false',
  );
  assertEqual((await repo.listSavedJourneys()).length, 0, 'list is empty');
});

registerTest('Toggle favorite stations on/off and list ordered by createdAtUtc DESC', async () => {
  let tick = 1;
  const repo = createInMemoryUserDataRepository({
    now: () => `2026-12-06T12:10:0${tick++}Z`,
    emitGlobalChange: false,
  });

  const add1 = await repo.toggleFavoriteStation({
    stationId: 'SYNTH_STN_A',
    stationName: 'Synth Alpha',
    operatorId: 'SYNTH_OP',
  });
  assertEqual(add1.isFavorite, true, 'added favorite 1');

  const add2 = await repo.toggleFavoriteStation({
    stationId: 'SYNTH_STN_B',
    stationName: 'Synth Beta',
    operatorId: 'SYNTH_OP',
  });
  assertEqual(add2.isFavorite, true, 'added favorite 2');
  assert(await repo.isStationFavorite('SYNTH_STN_A'), 'station A is favorite');

  const list = await repo.listFavoriteStations();
  assertEqual(list.length, 2, 'two favorites listed');
  assertEqual(list[0]!.stationId, 'SYNTH_STN_B', 'newest favorite first');

  const remove1 = await repo.toggleFavoriteStation({
    stationId: 'SYNTH_STN_A',
    stationName: 'Synth Alpha',
  });
  assertEqual(remove1.isFavorite, false, 'toggled off');
  assert(!(await repo.isStationFavorite('SYNTH_STN_A')), 'station A no longer favorite');
});

registerTest('Pub/sub listener fires on save, remove, and toggle mutations', async () => {
  const repo = createInMemoryUserDataRepository({ emitGlobalChange: true });
  let notifications = 0;
  const unsubscribe = subscribeToUserDataChanges(() => {
    notifications += 1;
  });

  try {
    const saved = await repo.saveJourney({
      originStationId: 'SYNTH_STN_X',
      originStationName: 'Synth X',
      destinationStationId: 'SYNTH_STN_Y',
      destinationStationName: 'Synth Y',
      preference: 'FASTEST',
    });
    assertEqual(notifications, 1, 'notified on saveJourney');

    await repo.removeSavedJourney(saved.id);
    assertEqual(notifications, 2, 'notified on removeSavedJourney');

    await repo.toggleFavoriteStation({
      stationId: 'SYNTH_STN_X',
      stationName: 'Synth X',
    });
    assertEqual(notifications, 3, 'notified on toggleFavoriteStation');
  } finally {
    unsubscribe();
  }
});

registerTest('Set, read, overwrite, and clear user settings', async () => {
  const repo = createInMemoryUserDataRepository({ emitGlobalChange: false });

  assertEqual(
    await repo.getUserSetting('gemini_api_key'),
    null,
    'unset setting returns null',
  );

  await repo.setUserSetting('gemini_api_key', '  SYNTH_KEY_1  ');
  assertEqual(
    await repo.getUserSetting('gemini_api_key'),
    'SYNTH_KEY_1',
    'setting trimmed and stored',
  );

  await repo.setUserSetting('gemini_api_key', 'SYNTH_KEY_2');
  assertEqual(
    await repo.getUserSetting('gemini_api_key'),
    'SYNTH_KEY_2',
    'setting overwritten cleanly',
  );

  await repo.setUserSetting('gemini_api_key', null);
  assertEqual(
    await repo.getUserSetting('gemini_api_key'),
    null,
    'clearing setting with null deletes value',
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

  console.log(`\nUser Data Repository Tests: ${passed}/${tests.length} passed, ${failed} failed.`);
  if (failed > 0) {
    throw new Error(`${failed} user data repository test(s) failed.`);
  }
}

runAll().catch((err) => {
  console.error(err);
  throw err;
});
