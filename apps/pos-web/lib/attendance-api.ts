"use client";

import { apiFetch } from "./api";

export type AttendanceAction = "START" | "BREAK" | "RESUME" | "END";
export type AttendanceState =
  | "OFF_DUTY"
  | "WORKING"
  | "ON_BREAK"
  | "TRANSFER_REVIEW";

export type AttendanceEvent = {
  sequence: number;
  action: AttendanceAction;
  occurredAt: string;
};

export type AttendanceHistory = {
  timezone: string;
  state: AttendanceState;
  events: AttendanceEvent[];
  nextBefore: number | null;
};

export function getAttendanceHistory(
  options: { before?: number; signal?: AbortSignal } = {},
) {
  const query = options.before === undefined ? "" : `?before=${options.before}`;
  return apiFetch<AttendanceHistory>(
    `/attendance/me${query}`,
    {
      cache: "no-store",
      signal: options.signal ?? null,
    },
    { liveOnly: true },
  );
}

export function recordAttendance(action: AttendanceAction, key: string) {
  return apiFetch<{ event: AttendanceEvent; replayed: boolean }>(
    "/attendance/me/events",
    {
      method: "POST",
      headers: { "Idempotency-Key": key },
      body: JSON.stringify({ action }),
      cache: "no-store",
    },
    { liveOnly: true },
  );
}
