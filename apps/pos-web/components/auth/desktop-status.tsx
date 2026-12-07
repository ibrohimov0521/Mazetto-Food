"use client";

import {
  AlertTriangle,
  Cloud,
  CloudOff,
  GitCompareArrows,
  LockKeyhole,
  RefreshCw,
  X,
} from "lucide-react";
import Link from "next/link";
import { apiFetch } from "../../lib/api";
import { readSession } from "../../lib/session";
import { useEffect, useState } from "react";
import { Badge } from "../admin-ui/badge";
import { Button } from "../admin-ui/button";
import { Modal } from "../admin-ui/modal";
import { DesktopUpdateControls } from "./desktop-update-controls";

type DesktopStatus = {
  mode: "online" | "offline" | "starting";
  lastOnlineAt: string | null;
  cachedResponses: number;
  pendingCommands: number;
  sendingCommands?: number;
  conflictCommands?: number;
  deadLetterCommands?: number;
  pendingPrintJobs: number;
  deadLetterPrintJobs?: number;
};

type OutboxCommand = {
  id: string;
  idempotencyKey: string;
  commandType: string;
  aggregateType: string;
  aggregateId: string | null;
  state: "pending" | "sending" | "acknowledged" | "conflict" | "dead_letter";
  attempts: number;
  canCancel: boolean;
  createdAt: string;
  nextAttemptAt: string | null;
  lastError: string | null;
  payload: {
    method?: string;
    pathname?: string;
    queuedAt?: string;
  };
};

type LocalPrintJob = {
  id: string;
  documentType: string;
  state: string;
  attempts: number;
  createdAt: string;
  lastError: string | null;
  attemptHistory?: LocalPrintAttempt[];
};

type LocalPrintAttempt = {
  attemptNumber: number;
  startedAt: string;
  outcome: string | null;
  errorCode: string | null;
  errorMessage: string | null;
};

type OutboxPayload = {
  summary: DesktopStatus;
  commands: OutboxCommand[];
  printJobs?: LocalPrintJob[];
};

type ConflictComparison = {
  command: {
    id: string;
    commandType: string;
    aggregateType: string;
    aggregateId: string | null;
    idempotencyKey: string;
    baseVersion: number | null;
    canCancel: boolean;
    payload: { method?: string; pathname?: string; body: unknown };
    lastError: string | null;
  };
  comparison: {
    resourcePath: string;
    expectedVersion: number | null;
    server: { status: number; contentType: string; body: unknown };
  };
};

export function DesktopStatusBadge() {
  const [isDesktop, setIsDesktop] = useState(false);
  const [status, setStatus] = useState<DesktopStatus | null>(null);
  const [outboxOpen, setOutboxOpen] = useState(false);
  const [section, setSection] = useState<"queue" | "print" | "device">("queue");
  const [outbox, setOutbox] = useState<OutboxPayload | null>(null);
  const [outboxError, setOutboxError] = useState("");
  const [busyCommandId, setBusyCommandId] = useState<string | null>(null);
  const [busyPrintId, setBusyPrintId] = useState<string | null>(null);
  const [comparison, setComparison] = useState<{
    commandId: string;
    data: ConflictComparison;
  } | null>(null);
  const [comparisonBusyId, setComparisonBusyId] = useState<string | null>(null);
  const [supportBusy, setSupportBusy] = useState(false);

  useEffect(() => {
    const desktop = window.navigator.userAgent.includes("MAZETTO-Desktop/");
    setIsDesktop(desktop);
    if (!desktop) {
      return;
    }

    let active = true;
    const refresh = async () => {
      try {
        const response = await fetch("http://127.0.0.1:7359/desktop/status", {
          cache: "no-store",
        });
        const payload = (await response.json()) as {
          data?: DesktopStatus;
        };
        if (active && payload.data) {
          setStatus(payload.data);
        }
      } catch {
        if (active) {
          setStatus((current) =>
            current ? { ...current, mode: "offline" } : null,
          );
        }
      }
    };

    void refresh();
    const timer = window.setInterval(() => void refresh(), 5_000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const sendHeartbeat = () => {
      const version = window.navigator.userAgent.match(
        /MAZETTO-Desktop\/([^\s]+)/,
      )?.[1];
      void apiFetch("/devices/heartbeat", {
        method: "POST",
        body: JSON.stringify(version ? { softwareVersion: version } : {}),
      }).catch(() => undefined);
    };

    sendHeartbeat();
    const timer = window.setInterval(sendHeartbeat, 30_000);

    return () => window.clearInterval(timer);
  }, []);

  async function exportSupportBundle(): Promise<void> {
    if (!window.mazettoDesktop?.support) return;
    setSupportBusy(true);
    setOutboxError("");
    try {
      const result = await window.mazettoDesktop.support.export();
      if (result) {
        setOutboxError("Diagnostika fayli saqlandi.");
      }
    } catch (error) {
      setOutboxError(
        error instanceof Error
          ? error.message
          : "Diagnostika fayli yaratilmadi.",
      );
    } finally {
      setSupportBusy(false);
    }
  }
  if (!isDesktop) {
    return null;
  }

  const mode = status?.mode ?? "starting";
  const label =
    mode === "online" ? "Jonli" : mode === "offline" ? "Oflayn" : "Ulanmoqda";
  const pending = status?.pendingCommands ?? 0;
  const sending = status?.sendingCommands ?? 0;
  const blocked =
    (status?.conflictCommands ?? 0) + (status?.deadLetterCommands ?? 0);
  const failedPrintJobs =
    outbox?.printJobs?.filter((job) => job.state === "dead_letter") ?? [];
  const failedPrintCount = status?.deadLetterPrintJobs ?? failedPrintJobs.length;
  const alerts = pending + sending + blocked + failedPrintCount;
  const uncertainPrintJobs = failedPrintJobs.filter(isUncertainPrintJob);
  const Icon =
    mode === "online" ? Cloud : mode === "offline" ? CloudOff : RefreshCw;
  const title = status
    ? `${label}. Cache: ${status.cachedResponses}; navbat: ${pending}; yuborilmoqda: ${sending}; bloklangan: ${blocked}; chek: ${status.pendingPrintJobs}`
    : "Desktop runtime holati tekshirilmoqda";

  async function loadOutbox(): Promise<void> {
    setOutboxError("");
    try {
      const payload = await desktopFetch<OutboxPayload>("/desktop/outbox");
      setOutbox(payload);
      setStatus(payload.summary);
    } catch (caught) {
      setOutboxError(
        caught instanceof Error ? caught.message : "Navbatni o'qib bo'lmadi.",
      );
    }
  }

  async function retryPrintJob(job: LocalPrintJob): Promise<void> {
    if (
      isUncertainPrintJob(job) &&
      !window.confirm(
        "Chek qog'ozini printerdan tekshiring. Agar chek chiqqan bo'lsa, qayta chop etish dublikat chiqarishi mumkin. Baribir qayta chop etilsinmi?",
      )
    ) {
      return;
    }
    const jobId = job.id;
    setBusyPrintId(jobId);
    setOutboxError("");
    try {
      const payload = await desktopFetch<OutboxPayload>(
        "/desktop/prints/" + encodeURIComponent(jobId) + "/retry",
        { method: "POST" },
      );
      setOutbox(payload);
      setStatus(payload.summary);
    } catch (caught) {
      setOutboxError(
        caught instanceof Error ? caught.message : "Chek qayta yuborilmadi.",
      );
    } finally {
      setBusyPrintId(null);
    }
  }
  async function mutateCommand(
    commandId: string,
    action: "retry" | "cancel",
  ): Promise<void> {
    if (
      action === "cancel" &&
      !window.confirm(
        "Faqat hali yuborilmagan amal va chop etilmagan hujjatlar bekor qilinadi. Davom etasizmi?",
      )
    ) {
      return;
    }
    setBusyCommandId(commandId);
    setOutboxError("");
    try {
      const payload = await desktopFetch<OutboxPayload>(
        `/desktop/outbox/${encodeURIComponent(commandId)}/${action}`,
        { method: "POST" },
      );
      setOutbox(payload);
      setStatus(payload.summary);
    } catch (caught) {
      setOutboxError(
        caught instanceof Error ? caught.message : "Amal bajarilmadi.",
      );
    } finally {
      setBusyCommandId(null);
    }
  }

  async function compareCommand(command: OutboxCommand): Promise<void> {
    setComparisonBusyId(command.id);
    setOutboxError("");
    try {
      const data = await desktopFetch<ConflictComparison>(
        `/desktop/outbox/${encodeURIComponent(command.id)}/compare`,
      );
      setComparison({ commandId: command.id, data });
    } catch (caught) {
      setOutboxError(
        caught instanceof Error
          ? caught.message
          : "Taqqoslashni olib bo'lmadi.",
      );
    } finally {
      setComparisonBusyId(null);
    }
  }
  return (
    <>
      <button
        aria-live="polite"
        className={`flex h-7 shrink-0 items-center gap-1 rounded-mz-pill border px-2 text-[10px] font-bold ${
          mode === "online"
            ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-100"
            : mode === "offline"
              ? "border-amber-300/50 bg-amber-300/10 text-amber-100"
              : "border-white/20 bg-white/5 text-mz-shell-fg-muted"
        }`}
        onClick={() => {
          setSection(failedPrintCount > 0 && blocked === 0 ? "print" : "queue");
          setComparison(null);
          setOutboxOpen(true);
          void loadOutbox();
        }}
        aria-label={`Desktop holati: ${label}${alerts ? `, ${alerts} ta navbat yoki xato` : ""}`}
        aria-haspopup="dialog"
        title={title}
        type="button"
      >
        <Icon
          aria-hidden="true"
          className={mode === "starting" ? "animate-spin" : ""}
          size={13}
        />
        <span className="hidden sm:inline">{label}</span>
        {alerts > 0 ? (
          <span className="rounded-mz-pill bg-white/15 px-1.5 py-0.5 text-[9px]">
            {alerts}
          </span>
        ) : null}
      </button>

      <Modal
        description="Navbat, chop etish va qurilma sozlamalari."
        footer={
          <>
            <Button onClick={() => void loadOutbox()} size="sm" variant="ghost">
              Yangilash
            </Button>
            <Button onClick={() => setOutboxOpen(false)} size="sm">
              Yopish
            </Button>
          </>
        }
        isOpen={outboxOpen}
        onClose={() => setOutboxOpen(false)}
        title="Desktop holati"
      >
        <div className="grid gap-3">
          {outboxError ? (
            <div className="flex gap-2 rounded-mz-card border border-mz-danger-accent bg-mz-danger-bg p-3 text-[13px] text-mz-danger">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{outboxError}</span>
            </div>
          ) : null}

          <div role="group" aria-label="Desktop bo‘limlari" className="flex flex-wrap gap-1 rounded-mz-control bg-mz-surface-sunken p-1">
            {([
              ["queue", "Navbat"],
              ["print", failedPrintCount ? `Cheklar · ${failedPrintCount} xato` : "Cheklar"],
              ["device", "Qurilma"],
            ] as const).map(([key, name]) => (
              <button type="button" aria-pressed={section === key} key={key}
                className={`min-h-9 rounded-mz-control px-3 text-sm font-semibold ${section === key ? "bg-mz-surface text-mz-text shadow-sm" : "text-mz-text-muted hover:bg-mz-surface"}`}
                onClick={() => setSection(key)}>
                {name}
              </button>
            ))}
          </div>
          {section === "device" ? (
            <section aria-label="Qurilma" className="grid gap-2">
          <div className="rounded-mz-card border border-mz-border bg-mz-surface-sunken p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-mz-text">
                Ulanish holati
              </p>
              <Badge
                tone={
                  mode === "online"
                    ? "success"
                    : mode === "offline"
                      ? "warning"
                      : "neutral"
                }
                withDot
              >
                {label}
              </Badge>
            </div>
            <div className="mt-2 grid gap-1 text-[12px] text-mz-text-muted sm:grid-cols-2">
              <span>
                Oxirgi jonli ulanish: {formatDesktopTime(status?.lastOnlineAt)}
              </span>
              <span>Kesh: {status?.cachedResponses ?? 0} ta endpoint</span>
            </div>
          </div>

          <Link
            className="flex items-center justify-between gap-3 rounded-mz-card border border-mz-border bg-mz-surface p-4 text-sm font-semibold text-mz-primary hover:bg-mz-surface-sunken"
            href="/admin/print-settings"
            onClick={() => setOutboxOpen(false)}
          >
            <span>Printer va chek ko‘rinishi sozlamalari</span>
            <span aria-hidden="true">→</span>
          </Link>
          <DesktopUpdateControls />
          <div className="flex justify-end">
            <Button
              isLoading={supportBusy}
              onClick={() => void exportSupportBundle()}
              size="sm"
              variant="ghost"
            >
              Diagnostika fayli
            </Button>
          </div>

            </section>
          ) : null}

          {section === "queue" ? (
            <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <QueueStat label="Kutmoqda" value={status?.pendingCommands ?? 0} />
            <QueueStat
              label="Yuborilyapti"
              value={status?.sendingCommands ?? 0}
            />
            <QueueStat label="Bloklangan" value={blocked} />
            <QueueStat label="Cheklar" value={status?.pendingPrintJobs ?? 0} />
          </div>

          {outbox?.commands.length ? (
            <div className="grid max-h-80 gap-2 overflow-y-auto pr-1">
              {outbox.commands.map((command) => (
                <div
                  className="rounded-mz-card border border-mz-border bg-mz-surface-sunken p-3"
                  key={command.id}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-semibold text-mz-text">
                          {command.commandType}
                        </p>
                        <Badge tone={commandStateTone(command.state)} withDot>
                          {commandStateLabel(command.state)}
                        </Badge>
                      </div>
                      <p className="mt-1 truncate text-[12px] text-mz-text-muted">
                        {command.payload.pathname ?? command.aggregateType}
                        {command.aggregateId ? ` · ${command.aggregateId}` : ""}
                      </p>
                      {command.lastError ? (
                        <p className="mt-2 line-clamp-2 text-[12px] text-mz-danger">
                          {command.lastError}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 gap-1">
                      {command.state === "conflict" ||
                      command.state === "dead_letter" ? (
                        <Button
                          aria-label="Server holati bilan taqqoslash"
                          disabled={comparisonBusyId === command.id}
                          isLoading={comparisonBusyId === command.id}
                          onClick={() => void compareCommand(command)}
                          size="sm"
                          title="Server holati bilan taqqoslash"
                          variant="ghost"
                        >
                          <GitCompareArrows className="h-3.5 w-3.5" />
                        </Button>
                      ) : null}
                      <Button
                        disabled={command.state === "sending"}
                        isLoading={busyCommandId === command.id}
                        onClick={() => void mutateCommand(command.id, "retry")}
                        size="sm"
                        variant="ghost"
                      >
                        Qayta
                      </Button>
                      {command.canCancel ? (
                        <Button
                          aria-label="Sinxronlanmagan amalni bekor qilish"
                          disabled={command.state === "sending"}
                          isLoading={busyCommandId === command.id}
                          onClick={() =>
                            void mutateCommand(command.id, "cancel")
                          }
                          size="sm"
                          title="Sinxronlanmagan amalni bekor qilish"
                          variant="danger"
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      ) : (
                        <span
                          className="inline-flex h-9 items-center px-2 text-mz-text-muted"
                          title="Pul, savdo, yuborilgan yoki chop etilgan/qaram amalni xavfsiz bekor qilib bo'lmaydi."
                        >
                          <LockKeyhole
                            aria-label="Bekor qilish mumkin emas"
                            size={15}
                          />
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-mz-card border border-dashed border-mz-border bg-mz-surface-sunken p-5 text-center text-sm text-mz-text-muted">
              {outbox ? "Navbat bo‘sh." : "Navbat yuklanmoqda…"}
            </div>
          )}

          {comparison ? (
            <div className="rounded-mz-card border border-mz-warning-accent bg-mz-warning-bg p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-mz-text">
                    Konflikt taqqoslanishi
                  </p>
                  <p className="mt-1 text-[12px] text-mz-text-muted">
                    Lokal amal va serverdagi hozirgi holat yonma-yon
                    tekshirildi.
                  </p>
                </div>
                <Button
                  aria-label="Taqqoslashni yopish"
                  onClick={() => setComparison(null)}
                  size="sm"
                  title="Taqqoslashni yopish"
                  variant="ghost"
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
              <div className="mt-3 grid gap-2 text-[12px] text-mz-text-muted sm:grid-cols-2">
                <span>Amal: {comparison.data.command.commandType}</span>
                <span>
                  Kutilgan versiya:{" "}
                  {comparison.data.comparison.expectedVersion ??
                    "ko'rsatilmagan"}
                </span>
                <span>
                  Server javobi: {comparison.data.comparison.server.status}
                </span>
                <span>Resurs: {comparison.data.comparison.resourcePath}</span>
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <div>
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-mz-text-muted">
                    Lokal yuborilgan qiymat
                  </p>
                  <pre className="max-h-40 overflow-auto rounded-mz-control bg-mz-surface p-2 text-[11px] text-mz-text">
                    {JSON.stringify(
                      comparison.data.command.payload.body,
                      null,
                      2,
                    )}
                  </pre>
                </div>
                <div>
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-mz-text-muted">
                    Serverdagi hozirgi qiymat
                  </p>
                  <pre className="max-h-40 overflow-auto rounded-mz-control bg-mz-surface p-2 text-[11px] text-mz-text">
                    {JSON.stringify(
                      comparison.data.comparison.server.body,
                      null,
                      2,
                    )}
                  </pre>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <Button
                  disabled={busyCommandId === comparison.commandId}
                  isLoading={busyCommandId === comparison.commandId}
                  onClick={() =>
                    void mutateCommand(comparison.commandId, "retry")
                  }
                  size="sm"
                  variant="ghost"
                >
                  Qayta yuborish
                </Button>
                {comparison.data.command.canCancel ? (
                  <Button
                    disabled={busyCommandId === comparison.commandId}
                    isLoading={busyCommandId === comparison.commandId}
                    onClick={() =>
                      void mutateCommand(comparison.commandId, "cancel")
                    }
                    size="sm"
                    variant="danger"
                  >
                    Bekor qilish
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
            </>
          ) : null}
          {section === "print" ? (
            <section aria-label="Cheklar" className="grid gap-2">
              <QueueStat label="Chop etish navbatida" value={status?.pendingPrintJobs ?? 0} />
          {failedPrintJobs.length ? (
            <div className="grid gap-2 rounded-mz-card border border-mz-danger-accent bg-mz-danger-bg p-3">
              {uncertainPrintJobs.length ? (
                <p className="text-xs text-mz-danger" role="note">
                  {uncertainPrintJobs.length} ta chek natijasi noaniq. Qayta
                  yuborishdan oldin printerdan qog'oz chiqqanini tekshiring;
                  avtomatik dublikat chiqarilmaydi.
                </p>
              ) : null}
              <p className="text-sm font-semibold text-mz-danger">
                Qayta chop etish kerak
              </p>
              {failedPrintJobs.map((job) => (
                <div
                  className="grid gap-3 rounded-mz-control border border-mz-border bg-mz-surface p-3"
                  key={job.id}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-mz-text">
                        {job.documentType === "KITCHEN"
                          ? "Oshxona nusxasi"
                          : job.documentType === "RECEIPT"
                            ? "Mijoz cheki"
                            : job.documentType}
                      </p>
                      <p className="mt-1 text-[12px] text-mz-danger">
                        {job.lastError || "Printer javob bermadi."}
                      </p>
                    </div>
                    <Button
                      disabled={busyPrintId === job.id}
                      isLoading={busyPrintId === job.id}
                      onClick={() => void retryPrintJob(job)}
                      size="sm"
                    >
                      Qayta chop etish
                    </Button>
                  </div>
                  {job.attemptHistory?.length ? (
                    <div className="rounded-mz-control bg-mz-surface-sunken p-3">
                      <p className="text-xs font-semibold text-mz-text">
                        Chop etish tarixi
                      </p>
                      <ol className="mt-2 grid gap-2 text-xs text-mz-text-muted">
                        {job.attemptHistory
                          .slice(-3)
                          .reverse()
                          .map((attempt) => (
                            <li
                              className="grid gap-1 sm:grid-cols-[1fr_auto]"
                              key={attempt.attemptNumber}
                            >
                              <span>
                                {getPrintAttemptLabel(attempt)} -{" "}
                                {new Date(attempt.startedAt).toLocaleString(
                                  "uz-UZ",
                                )}
                              </span>
                              {attempt.errorMessage ? (
                                <span
                                  className={
                                    attempt.errorCode === "operator_action"
                                      ? "text-mz-text-muted"
                                      : "text-mz-danger"
                                  }
                                >
                                  {attempt.errorMessage}
                                </span>
                              ) : null}
                            </li>
                          ))}
                      </ol>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-mz-card border border-mz-border p-3 text-sm text-mz-text-muted">
              {outbox ? "Qayta chop etilishi kerak bo‘lgan chek yo‘q." : "Cheklar yuklanmoqda…"}
            </p>
          )}

            </section>
          ) : null}
        </div>
      </Modal>
    </>
  );
}

function QueueStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-mz-card border border-mz-border bg-mz-surface-sunken p-2">
      <p className="text-[11px] text-mz-text-muted">{label}</p>
      <p className="text-lg font-bold text-mz-text">{value}</p>
    </div>
  );
}

function commandStateLabel(commandState: OutboxCommand["state"]): string {
  switch (commandState) {
    case "pending":
      return "Kutmoqda";
    case "sending":
      return "Yuborilyapti";
    case "conflict":
      return "Tekshirish kerak";
    case "dead_letter":
      return "To'xtagan";
    default:
      return "Yakunlangan";
  }
}

function commandStateTone(commandState: OutboxCommand["state"]) {
  if (commandState === "pending") return "warning";
  if (commandState === "sending") return "info";
  if (commandState === "conflict" || commandState === "dead_letter") {
    return "danger";
  }
  return "success";
}

function formatDesktopTime(value: string | null | undefined): string {
  if (!value) {
    return "Hali ulanmagan";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Noma'lum";
  }

  return date.toLocaleString("uz-UZ", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "2-digit",
  });
}
async function desktopFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  const session = readSession();
  if (session) {
    headers.set(
      "Authorization",
      session.tokens.tokenType + " " + session.tokens.accessToken,
    );
  }
  const response = await fetch(`http://127.0.0.1:7359${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });
  const payload = (await response.json()) as {
    ok?: boolean;
    data?: T;
    error?: { message?: string };
  };

  if (!response.ok || payload.ok === false || !payload.data) {
    throw new Error(payload.error?.message ?? "Desktop gateway javob bermadi.");
  }

  return payload.data;
}

function isUncertainPrintJob(job: LocalPrintJob): boolean {
  return (
    /qog'ozni tekshiring/i.test(job.lastError ?? "") ||
    job.attemptHistory?.some(
      (attempt) =>
        attempt.outcome === "ambiguous" ||
        attempt.errorCode === "process_interrupted",
    ) === true
  );
}

function getPrintAttemptLabel(attempt: LocalPrintAttempt): string {
  if (attempt.errorCode === "operator_action") {
    return "Qo'lda qayta chop etish so'raldi";
  }
  if (attempt.outcome === "printed") return "Muvaffaqiyatli chop etildi";
  if (attempt.outcome === "failed") return "Chop etish muvaffaqiyatsiz";
  if (attempt.outcome === "ambiguous") return "Natija noaniq";
  return "Boshlanishi qayd etildi";
}
