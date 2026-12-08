"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../../../components/auth/auth-provider";
import { StaffShell } from "../../../components/staff/staff-shell";
import { ApiRequestError } from "../../../lib/api";
import {
  getAttendanceHistory,
  recordAttendance,
  type AttendanceAction,
  type AttendanceHistory,
  type AttendanceState,
} from "../../../lib/attendance-api";
import { getPrimaryRedirect } from "../../../lib/auth";

const actions: Record<AttendanceState, AttendanceAction[]> = {
  OFF_DUTY: ["START"],
  WORKING: ["BREAK", "END"],
  ON_BREAK: ["RESUME", "END"],
  TRANSFER_REVIEW: [],
};
const actionLabels: Record<AttendanceAction, string> = {
  START: "Ishni boshlash",
  BREAK: "Tanaffusni boshlash",
  RESUME: "Ishga qaytish",
  END: "Ishni yakunlash",
};
const eventLabels: Record<AttendanceAction, string> = {
  START: "Ish boshlandi",
  BREAK: "Tanaffus boshlandi",
  RESUME: "Ish davom etdi",
  END: "Ish yakunlandi",
};
const stateLabels: Record<AttendanceState, string> = {
  OFF_DUTY: "Ish vaqti boshlanmagan",
  WORKING: "Ish vaqti davom etmoqda",
  ON_BREAK: "Tanaffus",
  TRANSFER_REVIEW: "Filial bo‘yicha tekshiruv kerak",
};
const control =
  "inline-flex min-h-11 items-center justify-center rounded-mz-control border border-mz-border px-3 py-2 text-sm font-semibold text-mz-text transition hover:bg-mz-surface-sunken focus-visible:outline-2 focus-visible:outline-mz-accent disabled:opacity-50";

function formatTime(time: string, timezone: string) {
  const options: Intl.DateTimeFormatOptions = {
    dateStyle: "medium",
    timeStyle: "short",
  };
  try {
    return new Intl.DateTimeFormat("uz-UZ", {
      ...options,
      timeZone: timezone,
    }).format(new Date(time));
  } catch {
    return (
      new Intl.DateTimeFormat("uz-UZ", { ...options, timeZone: "UTC" }).format(
        new Date(time),
      ) + " UTC"
    );
  }
}

type Pending = { action: AttendanceAction; key: string };

/** Online personal-device pilot. Never use local gateway cache/queue for attendance. */
export default function AttendancePage() {
  const { user } = useAuth();
  const scope = [
    user?.id,
    user?.tenantId,
    user?.branchId,
    user?.employeeId,
  ].join("/");

  return (
    <AttendanceWorkspace
      key={scope}
      home={user ? getPrimaryRedirect(user) : "/login"}
    />
  );
}

function AttendanceWorkspace({ home }: { home: string }) {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [online, setOnline] = useState(true);
  const [history, setHistory] = useState<AttendanceHistory | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const requestInFlight = useRef(false);
  const alive = useRef(false);
  const reading = useRef<AbortController | null>(null);

  const refresh = useCallback(async (before?: number) => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    setLoading(true);
    setError(null);
    try {
      const next = await getAttendanceHistory({
        ...(before === undefined ? {} : { before }),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setUnavailable(false);
      setHistory((current) =>
        before && current
          ? { ...next, events: [...current.events, ...next.events] }
          : next,
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      if (
        err instanceof ApiRequestError &&
        (err.status === 403 || err.status === 404)
      ) {
        setUnavailable(true);
        setHistory(null);
      } else {
        // Never present a prior read as a current server confirmation after a network failure.
        setHistory(null);
        setError(
          "Davomatni yuklab bo‘lmadi. Aloqani tekshirib, qayta urining.",
        );
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    const allowed =
      Boolean(window.crypto?.randomUUID) &&
      !navigator.userAgent.includes("MAZETTO-Desktop/") &&
      !window.mazettoDesktop;
    setSupported(allowed);
    const update = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine && allowed) void refresh();
      else {
        reading.current?.abort();
        setLoading(false);
        setHistory(null);
      }
    };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      alive.current = false;
      reading.current?.abort();
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, [refresh]);

  async function submit(input: Pending) {
    if (!navigator.onLine || requestInFlight.current) return;
    requestInFlight.current = true;
    setPending(input);
    setSubmitting(true);
    setNotice(null);
    setError(null);
    try {
      const result = await recordAttendance(input.action, input.key);
      if (!alive.current) return;
      setPending(null);
      setNotice(eventLabels[result.event.action] + " · server tasdiqladi.");
      await refresh();
    } catch (err) {
      if (!alive.current) return;
      if (
        err instanceof ApiRequestError &&
        [400, 403, 404, 409].includes(err.status)
      ) {
        setPending(null);
        await refresh();
        if (alive.current)
          setNotice("Amal qabul qilinmadi. Joriy holatni tekshiring.");
      } else {
        setError(
          "Server tasdig‘i kelmadi. Boshqa amalni boshlamay, shu amalni qayta tekshiring.",
        );
      }
    } finally {
      requestInFlight.current = false;
      if (alive.current) setSubmitting(false);
    }
  }

  return (
    <StaffShell title="Davomat">
      <section
        className="mx-auto w-full max-w-3xl space-y-3 px-3 py-4 sm:px-6"
        aria-label="Shaxsiy davomat"
      >
        <Link
          href={home}
          className="inline-flex min-h-11 items-center text-sm font-medium text-mz-accent hover:underline"
        >
          Ish paneli
        </Link>
        <div className="rounded-mz-card border border-mz-border bg-mz-surface p-3 sm:p-4">
          <h2 className="text-xl font-bold text-mz-text">Ish vaqti</h2>
          {supported === false ? (
            <p className="mt-2 text-sm">
              Davomatni bog‘langan telefonda yoki tasdiqlangan staff veb
              sahifasida oching.
            </p>
          ) : unavailable ? (
            <p className="mt-2 text-sm">
              Davomat bu filial yoki hisob uchun hozir ochiq emas.
            </p>
          ) : !online ? (
            <p className="mt-2 text-sm" role="alert">
              Internet yo‘q. Davomat oflayn qayd etilmaydi.
            </p>
          ) : !history && !error ? (
            <p className="mt-2 text-sm" role="status">
              Davomat tekshirilmoqda…
            </p>
          ) : null}
          {history && online && !unavailable ? (
            <>
              <p className="mt-2 font-semibold" aria-label="Joriy holat">
                {stateLabels[history.state]}
              </p>
              {history.state === "TRANSFER_REVIEW" ? (
                <p className="mt-1 text-sm text-mz-text-muted">
                  Avvalgi filialda ochiq davomat qolgan. Rahbar bilan
                  tekshiring.
                </p>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  {actions[history.state].map((action) => (
                    <button
                      key={action}
                      type="button"
                      className={control}
                      disabled={Boolean(pending) || submitting || loading}
                      onClick={() =>
                        void submit({ action, key: crypto.randomUUID() })
                      }
                    >
                      {actionLabels[action]}
                    </button>
                  ))}
                </div>
              )}
              <p className="mt-3 text-xs text-mz-text-muted">
                Qaydlar server vaqti bilan saqlanadi.
              </p>
            </>
          ) : null}
          {notice ? (
            <p role="status" className="mt-2 text-sm">
              {notice}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="mt-2 text-sm text-mz-danger">
              {error}
            </p>
          ) : null}
          {pending && online && !submitting ? (
            <button
              type="button"
              className={`${control} mt-2`}
              onClick={() => void submit(pending)}
            >
              Amalni qayta tekshirish
            </button>
          ) : error && online && !pending && !loading ? (
            <button
              type="button"
              className={`${control} mt-2`}
              onClick={() => void refresh()}
            >
              Qayta yuklash
            </button>
          ) : null}
        </div>
        {history && online && !unavailable ? (
          <section className="rounded-mz-card border border-mz-border bg-mz-surface p-3 sm:p-4">
            <h2 className="text-lg font-bold text-mz-text">Mening qaydlarim</h2>
            {history.events.length ? (
              <ol className="mt-1 divide-y divide-mz-border">
                {history.events.map((event) => (
                  <li
                    className="flex flex-wrap justify-between gap-1 py-2 text-sm"
                    key={event.sequence}
                  >
                    <span>{eventLabels[event.action]}</span>
                    <time
                      className="text-mz-text-muted"
                      dateTime={event.occurredAt}
                    >
                      {formatTime(event.occurredAt, history.timezone)}
                    </time>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-1 text-sm text-mz-text-muted">
                Hozircha qaydlar yo‘q.
              </p>
            )}
            {history.nextBefore !== null ? (
              <button
                type="button"
                className={`${control} mt-2`}
                disabled={loading || Boolean(pending)}
                onClick={() => {
                  if (history.nextBefore !== null)
                    void refresh(history.nextBefore);
                }}
              >
                Oldingi qaydlar
              </button>
            ) : null}
          </section>
        ) : null}
      </section>
    </StaffShell>
  );
}
