import { useCallback, useEffect, useRef, useState } from "react";

export interface ApiState<T> {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
  /** Time of the last successful load */
  updatedAt: Date | undefined;
  reload: () => Promise<void>;
}

/**
 * Load data on mount and whenever deps change, optionally polling. A failed
 * refresh keeps the last good data visible alongside the error.
 */
export function useApi<T>(
  loader: () => Promise<T>,
  deps: unknown[],
  options: { refreshMs?: number } = {},
): ApiState<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<Error>();
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<Date>();
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  // Ignore answers to requests that were superseded by newer ones.
  const generation = useRef(0);

  const reload = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    try {
      const result = await loaderRef.current();
      if (current !== generation.current) return;
      setData(result);
      setError(undefined);
      setUpdatedAt(new Date());
    } catch (e) {
      if (current !== generation.current) return;
      setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    if (!options.refreshMs) return;
    const timer = window.setInterval(() => void reload(), options.refreshMs);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, options.refreshMs]);

  return { data, error, loading, updatedAt, reload };
}
