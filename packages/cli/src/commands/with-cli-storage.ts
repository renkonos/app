import { err, isErr, ok, ResultAsync } from "@onrails/result";
import type { Settings } from "@renkonos/core/settings";
import { SettingsLoader } from "@renkonos/core/settings-loader";
import { closeStorage, initializeStorage } from "@renkonos/storage";

/**
 * One-shot CLI DB access: load settings, open the pool, run `fn`, always close.
 * Server-shaped `initializeStorage()` leaves the pool open otherwise, so a CLI
 * process hangs after printing its result.
 */
export const withCliStorage = <T>(
  fn: (settings: Settings) => Promise<T>,
): ResultAsync<T, Error> =>
  ResultAsync.defer(async () => {
    const settingsResult = await new SettingsLoader().load();
    if (isErr(settingsResult)) {
      return err(
        new Error(`Could not load settings: ${settingsResult.error.message}`),
      );
    }
    initializeStorage(settingsResult.value);
    try {
      return ok(await fn(settingsResult.value));
    } finally {
      await closeStorage();
    }
  });
