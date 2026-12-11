import { useCallback, useState } from "react";

const MAX_HISTORY = 50;

export function useHistoryState<T>(initial: T | null) {
  const [past, setPast] = useState<T[]>([]);
  const [present, setPresent] = useState<T | null>(initial);
  const [future, setFuture] = useState<T[]>([]);

  const reset = useCallback((next: T | null) => {
    setPast([]);
    setPresent(next);
    setFuture([]);
  }, []);

  const commit = useCallback((updater: (prev: T) => T) => {
    setPresent((prev) => {
      if (prev === null) return prev;
      const next = updater(prev);
      if (next === prev) return prev;
      setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), prev]);
      setFuture([]);
      return next;
    });
  }, []);

  const undo = useCallback(() => {
    setPast((p) => {
      if (p.length === 0) return p;
      const previous = p[p.length - 1];
      setPresent((cur) => {
        if (cur !== null) {
          setFuture((f) => [cur, ...f.slice(0, MAX_HISTORY - 1)]);
        }
        return previous;
      });
      return p.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setPresent((cur) => {
        if (cur !== null) {
          setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), cur]);
        }
        return next;
      });
      return f.slice(1);
    });
  }, []);

  return {
    state: present,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    reset,
    commit,
    undo,
    redo,
  };
}
