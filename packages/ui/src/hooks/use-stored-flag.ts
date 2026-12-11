import { usePersisted } from "./use-persisted";

export type StoredValidator<T> = (raw: unknown) => T | undefined;

/**
 * Persisted boolean or validated JSON flag in `localStorage`.
 * Booleans store as `"on"` / `"off"`; anything else falls back to `initial`.
 */
export function useStoredFlag(
  key: string,
  initial: boolean,
): readonly [boolean, (next: boolean) => void];
export function useStoredFlag<T>(
  key: string,
  initial: T,
  validate: StoredValidator<T>,
): readonly [T, (next: T) => void];
export function useStoredFlag<T>(
  key: string,
  initial: T,
  validate?: StoredValidator<T>,
) {
  return usePersisted<T>("local", key, {
    parse: (raw) => {
      if (raw === null) return initial;
      if (!validate) {
        return (raw === "on" ? true : raw === "off" ? false : initial) as T;
      }
      try {
        return validate(JSON.parse(raw)) ?? initial;
      } catch {
        return initial;
      }
    },
    serialize: (value) =>
      validate ? JSON.stringify(value) : value ? "on" : "off",
  });
}
