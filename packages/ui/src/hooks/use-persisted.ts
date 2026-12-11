import {
  type Dispatch,
  type SetStateAction,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/** `local` outlives the tab; `session` is the tab's own. */
export type StorageArea = "local" | "session";

export type SafeStorage = {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
};

/**
 * `localStorage` or `sessionStorage` that never throws. Safe on SSR, private
 * mode, or blocked/full storage. Matches the storage shape expected by
 * `react-resizable-panels`'s `useDefaultLayout`.
 */
export const safeStorage = (area: StorageArea): SafeStorage => {
  const open = () => (area === "local" ? localStorage : sessionStorage);
  return {
    getItem: (key: string): string | null => {
      try {
        return open().getItem(key);
      } catch {
        return null;
      }
    },
    setItem: (key: string, value: string): void => {
      try {
        open().setItem(key, value);
      } catch {
        /* Not kept: the value lasts this page. */
      }
    },
  };
};

export type StorageCodec<T> = {
  readonly parse: (raw: string | null) => T;
  readonly serialize: (value: T) => string;
};

/**
 * SSR-safe state persisted under `key`. Starts from the default on initial
 * render (avoiding SSR hydration mismatches), hydrates from storage on mount,
 * and writes back only after subsequent user changes.
 */
export function usePersisted<T>(
  area: StorageArea,
  key: string,
  codec: StorageCodec<T>,
): readonly [T, Dispatch<SetStateAction<T>>] {
  const codecRef = useRef(codec);
  codecRef.current = codec;

  const [value, set] = useState<T>(() => codec.parse(null));
  const hydratedKey = useRef<string | null>(null);
  const kept = useRef(value);
  const fullKey = `${area}:${key}`;

  useIsomorphicLayoutEffect(() => {
    const raw = safeStorage(area).getItem(key);
    const parsed = codecRef.current.parse(raw);
    hydratedKey.current = fullKey;
    kept.current = parsed;
    set(parsed);
  }, [area, key, fullKey]);

  useEffect(() => {
    if (hydratedKey.current !== fullKey || Object.is(value, kept.current)) {
      return;
    }
    kept.current = value;
    safeStorage(area).setItem(key, codecRef.current.serialize(value));
  }, [area, key, fullKey, value]);

  return [value, set] as const;
}
