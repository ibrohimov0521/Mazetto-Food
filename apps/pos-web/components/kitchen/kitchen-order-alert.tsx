"use client";

import { requestSignal } from "../../lib/request-signal.mjs";


import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "../auth/auth-provider";
import { canAccessStaffWorkspace } from "../../lib/auth";
import { apiFetch } from "../../lib/api";
import {
  getApiFreshnessScope,
  isApiResponseCached,
} from "../../lib/offline-freshness.mjs";
import { getKitchenAlertTicketState } from "../../lib/kitchen-alert-state.mjs";
import { useStaffRealtime } from "../../lib/use-staff-realtime";
import {
  kitchenOrdersAcknowledgedEvent,
  kitchenSoundPreferenceEvent,
  readKitchenSoundPreference,
  useKitchenChime,
} from "./use-kitchen-chime";
import type { KitchenQueueResponse } from "./kitchen-types";

export function KitchenOrderAlert() {
  const pathname = usePathname();
  const { isReady, session, user } = useAuth();
  const canMonitor = Boolean(
    isReady && session && canAccessStaffWorkspace(user, "/kitchen"),
  );
  const shouldMonitor = canMonitor && pathname !== "/kitchen";
  const [soundOn, setSoundOn] = useState(true);
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [noticeCount, setNoticeCount] = useState(0);
  const previousIds = useRef(new Set<string>());
  const acknowledgedIds = useRef(new Set<string>());
  const requestInFlight = useRef(false);
  const noticeTimer = useRef<number | null>(null);

  const refreshQueue = useCallback(async () => {
    if (!shouldMonitor || requestInFlight.current) return;
    requestInFlight.current = true;
    const path = "/kitchen/orders";
    try {
      const queue = await apiFetch<KitchenQueueResponse>(path, {
        cache: "no-store",
        signal: requestSignal(12000),
      });
      if (isApiResponseCached(path, pathname, getApiFreshnessScope(user))) {
        return;
      }

      const state = getKitchenAlertTicketState(
        previousIds.current,
        queue.items,
        acknowledgedIds.current,
      );
      previousIds.current = state.activeIds;
      for (const id of acknowledgedIds.current) {
        if (!state.activeIds.has(id)) acknowledgedIds.current.delete(id);
      }
      setPendingIds(new Set(state.pendingIds));
      if (state.arrivedIds.length && pathname !== "/kitchen") {
        setNoticeCount(state.arrivedIds.length);
        if (noticeTimer.current !== null) {
          window.clearTimeout(noticeTimer.current);
        }
        noticeTimer.current = window.setTimeout(() => {
          setNoticeCount(0);
          noticeTimer.current = null;
        }, 8000);
      }
    } catch {
      // Realtime and polling retry without interrupting the current POS task.
    } finally {
      requestInFlight.current = false;
    }
  }, [shouldMonitor, pathname, user]);

  const realtimeState = useStaffRealtime({
    accessToken: shouldMonitor ? session?.tokens.accessToken : undefined,
    branchId: shouldMonitor ? user?.branchId : undefined,
    cursorScope:
      (user?.id ?? "staff") + ":kitchen-alert:" + (user?.branchId ?? "all"),
    onEvent: () => {
      void refreshQueue();
    },
  });

  const chime = useKitchenChime({
    soundOn: shouldMonitor && soundOn,
    alerting: pendingIds.size > 0 && pathname !== "/kitchen",
  });

  useEffect(() => {
    if (!canMonitor) {
      previousIds.current.clear();
      acknowledgedIds.current.clear();
      setPendingIds(new Set());
      setNoticeCount(0);
      return;
    }
    if (pathname === "/kitchen") return;
    void refreshQueue();
    const refresh = () => {
      if (document.visibilityState === "visible") void refreshQueue();
    };
    const timer = window.setInterval(
      refresh,
      realtimeState === "online" ? 30000 : 5000,
    );
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [canMonitor, pathname, realtimeState, refreshQueue]);

  useEffect(() => {
    const updateSoundPreference = () =>
      setSoundOn(readKitchenSoundPreference());
    updateSoundPreference();
    const acknowledge = (event: Event) => {
      const ids = (event as CustomEvent<{ ids?: unknown }>).detail?.ids;
      if (!Array.isArray(ids)) return;
      for (const id of ids) {
        if (typeof id === "string") acknowledgedIds.current.add(id);
      }
      setPendingIds(
        (current) =>
          new Set([...current].filter((id) => !acknowledgedIds.current.has(id))),
      );
    };
    window.addEventListener(kitchenSoundPreferenceEvent, updateSoundPreference);
    window.addEventListener(kitchenOrdersAcknowledgedEvent, acknowledge);
    window.addEventListener("storage", updateSoundPreference);
    return () => {
      window.removeEventListener(
        kitchenSoundPreferenceEvent,
        updateSoundPreference,
      );
      window.removeEventListener(kitchenOrdersAcknowledgedEvent, acknowledge);
      window.removeEventListener("storage", updateSoundPreference);
    };
  }, []);

  useEffect(
    () => () => {
      if (noticeTimer.current !== null) {
        window.clearTimeout(noticeTimer.current);
      }
    },
    [],
  );

  if (!canMonitor || !noticeCount || pathname === "/kitchen") return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-mz-border bg-mz-surface px-4 py-1 text-sm text-mz-text">
      <p role="status" className="min-w-0 flex-1 basis-32">
        {noticeCount} ta yangi oshxona buyurtmasi
      </p>
      {soundOn && !chime.unlocked ? (
        <button className="min-h-10 font-semibold text-mz-accent-strong" onClick={chime.unlock} type="button">
          Ovozni yoqish
        </button>
      ) : null}
      <Link className="inline-flex min-h-10 items-center font-semibold text-mz-accent-strong underline" href="/kitchen">
        Oshxonaga o‘tish
      </Link>
    </div>
  );
}
