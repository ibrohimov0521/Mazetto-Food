"use client";

import type { LatLngTuple } from "leaflet";
import { useEffect, useState } from "react";
import { courierFetch } from "./courier-fetch";
import { gpsFreshnessRemaining, isCurrentGpsFix } from "./courier-gps-freshness.mjs";

export type RoutePoint = { latitude: number; longitude: number };
type Stop = { orderId: string; destination: RoutePoint; arrivalSeconds: number };
type Plan = {
  status: string;
  origin?: RoutePoint;
  updatedAt?: string;
  geometry?: LatLngTuple[];
  stops?: Stop[];
  totalDistanceMeters?: number;
  steps?: { type: string; modifier?: string; name?: string; distanceMeters: number }[];
};

export function useCourierRoutePlan(orderKey: string) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    let pending: AbortController | undefined;
    let newestFixAt = 0;
    const canPoll = () => document.visibilityState === "visible" && navigator.onLine;
    const refresh = async () => {
      if (disposed || pending || !canPoll()) return;
      const request = new AbortController();
      pending = request;
      try {
        const response = await courierFetch<Plan>("/courier/navigation/plan", {
          cache:"no-store", signal: request.signal, timeoutMs: 9500,
        });
        if (disposed || pending !== request || request.signal.aborted || !canPoll()) return;
        if (response.status === "ready") {
          if (!gpsFreshnessRemaining(response.updatedAt)) {
            setPlan(current => current?.status === "ready" && gpsFreshnessRemaining(current.updatedAt)
              ? current : {status:"expired-gps"});
            return;
          }
          if (!isCurrentGpsFix(response.updatedAt, newestFixAt)) return;
          newestFixAt = Date.parse(response.updatedAt ?? "");
        }
        setPlan(response);
      } catch {
        if (!disposed && pending === request && !request.signal.aborted && canPoll()) setPlan({status:"offline"});
      } finally {
        if (pending === request) {
          pending = undefined;
          if (!disposed && canPoll()) timer = window.setTimeout(refresh,8000);
        }
      }
    };
    const connectivity = () => {
      window.clearTimeout(timer);
      pending?.abort();
      pending = undefined;
      setPlan(navigator.onLine ? null : {status:"offline"});
      if (canPoll()) void refresh();
    };
    document.addEventListener("visibilitychange", connectivity);
    window.addEventListener("online", connectivity);
    window.addEventListener("offline", connectivity);
    connectivity();
    return () => {
      disposed = true;
      pending?.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange",connectivity);
      window.removeEventListener("online",connectivity);
      window.removeEventListener("offline",connectivity);
    };
  }, [orderKey,revision]);
  useEffect(() => {
    if (plan?.status !== "ready") return;
    const timer = window.setTimeout(() => {
      setPlan(current => current === plan ? { status: "expired-gps" } : current);
    }, Math.max(0, gpsFreshnessRemaining(plan.updatedAt)));
    return () => window.clearTimeout(timer);
  }, [plan]);
  return { plan, refresh: () => { setPlan(null); setRevision(value => value + 1); } };
}
