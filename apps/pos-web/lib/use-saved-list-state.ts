"use client";

import { useCallback, useEffect, useState, type SetStateAction } from "react";
import { useAuth } from "../components/auth/auth-provider";

// Text searches can contain names or phone numbers. Keep those entries in
// the renderer only, not in tab storage; both modes use the account scope.
const memory = new Map<string, string | number>();

/** Keep list navigation state within this tab and the signed-in restaurant account. */
export function useSavedListState<T extends string | number>(
  field: string,
  initial: T,
  queryKey?: string,
  storage: "session" | "memory" = "session",
): [T, (next: SetStateAction<T>) => void] {
  const { user } = useAuth();
  const key = user
    ? JSON.stringify([
        "mazetto.list.v1", user.id, user.tenantId, user.membershipId,
        user.branchId, user.credentialVersion, field,
      ])
    : null;
  const [state, setState] = useState<{ key: string | null; value: T }>({ key, value: initial });

  useEffect(() => {
    let value = initial;
    try {
      const stored: unknown = !key ? null : storage === "memory"
        ? memory.get(key) : JSON.parse(sessionStorage.getItem(key) ?? "null");
      if (
        typeof stored === typeof initial &&
        (typeof stored === "string" ? stored.length <= 500 : Number.isSafeInteger(stored) && Number(stored) >= 0)
      ) {
        value = stored as T;
      }
      const requested = queryKey ? new URLSearchParams(window.location.search).get(queryKey) : null;
      if (requested !== null && typeof initial === "string") value = requested as T;
    } catch {
      // Storage can be unavailable in private browsing.
    }
    setState({ key, value });
  }, [initial, key, queryKey, storage]);

  const update = useCallback((next: SetStateAction<T>) => {
    setState((previous) => {
      const current = previous.key === key ? previous.value : initial;
      const value = typeof next === "function" ? next(current) : next;
      try {
        if (key && storage === "memory") {
          memory.delete(key);
          if (memory.size >= 96) memory.delete(memory.keys().next().value!);
          memory.set(key, value);
        } else if (key) sessionStorage.setItem(key, JSON.stringify(value));
      } catch {
        // Keep the current view usable when tab storage is unavailable.
      }
      return { key, value };
    });
  }, [initial, key, storage]);

  return [state.key === key ? state.value : initial, update];
}
