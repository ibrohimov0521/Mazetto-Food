"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/api";
import { Card, CardHeader } from "../admin-ui/card";

const campaignPath = "/homepage/telegram-campaigns";
type Campaign = {
  id: string;
  createdAt: string;
  summary: string;
  fileName: string | null;
  cancelledAt: string | null;
  total: number;
  sent: number;
  pending: number;
  processing: number;
  failed: number;
  skipped: number;
  cancelled: number;
  uncertain: number;
};
type QueueStatus = {
  paused: boolean;
  cooldownUntil: string | null;
  pending: number;
  processing: number;
  sent: number;
  failed: number;
  skipped: number;
  cancelled: number;
  uncertain: number;
};

export function AdminTelegramCampaign() {
  const [history, setHistory] = useState<Campaign[] | null>(null);
  const [queue, setQueue] = useState<QueueStatus | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const ctrl = new AbortController();
    let timer: number | undefined;
    async function read() {
      const options = { signal: ctrl.signal, cache: "no-store" } as const;
      const [rows, status] = await Promise.allSettled([
        apiFetch<Campaign[]>(campaignPath, options),
        apiFetch<QueueStatus>(campaignPath + "/queue", options),
      ]);
      if (ctrl.signal.aborted) return;
      if (rows.status === "fulfilled") setHistory(rows.value);
      if (status.status === "fulfilled") setQueue(status.value);
      setError(rows.status === "rejected" || status.status === "rejected"
        ? "Telegram statistikasi vaqtincha yangilanmadi." : "");
      const active = status.status === "fulfilled" && !status.value.paused &&
        (status.value.pending > 0 || status.value.processing > 0);
      timer = window.setTimeout(read, active ? 2000 : 10000);
    }
    void read();
    return () => { ctrl.abort(); window.clearTimeout(timer); };
  }, []);

  const cooldown = queue?.cooldownUntil && new Date(queue.cooldownUntil).getTime() > Date.now();
  const counts = queue && [
    ["Navbatda", queue.pending], ["Yuborilmoqda", queue.processing], ["Yuborildi", queue.sent],
    ["Xato", queue.failed], ["O‘tkazildi", queue.skipped], ["Bekor qilindi", queue.cancelled],
  ] as const;

  return (
    <Card>
      <CardHeader title="Telegram reklama statistikasi" />
      <div className="grid gap-4 px-3 pb-4 sm:px-5">
        {error && <p role="alert" className="text-sm text-mz-danger">{error}</p>}
        <section aria-label="Yuborish statistikasi" className="grid gap-2">
          {queue && (
            <>
              <p className={queue.paused || cooldown ? "text-xs text-mz-warning" : "text-xs text-mz-success"}>
                {queue.paused ? "Navbat pauzada" : cooldown ? "Navbat kutmoqda" : "Navbat faol"}
              </p>
              {counts && (
                <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-mz-control border border-mz-border bg-mz-border sm:grid-cols-6">
                  {counts.map(([label, value]) => (
                    <div key={label} className="bg-mz-surface-sunken px-2 py-2 text-center">
                      <dt className="text-xs text-mz-text-muted">{label}</dt>
                      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {queue.uncertain > 0 && (
                <p className="rounded-mz-control bg-mz-warning-bg px-3 py-2 text-xs text-mz-warning">
                  {queue.uncertain} ta xabar uchun yetkazish tasdig‘i kelmadi.
                </p>
              )}
            </>
          )}
        </section>
        <section aria-label="Kampaniyalar tarixi" className="grid gap-2">
          <h3 className="font-semibold">Kampaniyalar tarixi</h3>
          {!history && !error && <p role="status" className="text-sm text-mz-text-muted">Yuklanmoqda…</p>}
          {history?.length === 0 && <p className="text-sm text-mz-text-muted">Hali reklama xabari yuborilmagan.</p>}
          {!!history?.length && (
            <ul className="divide-y divide-mz-border rounded-mz-control border border-mz-border">
              {history.map(row => (
                <li key={row.id} className="grid gap-1 px-3 py-3 text-sm">
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0">
                      <strong className="block truncate">{row.summary || row.fileName || "Reklama xabari"}</strong>
                      <time className="text-xs text-mz-text-muted" dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleString("uz-UZ")}</time>
                    </div>
                    <span className="shrink-0 rounded-full bg-mz-surface-sunken px-2 py-1 text-xs font-medium tabular-nums">
                      {row.sent}/{row.total} yuborildi
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    {row.pending > 0 && <span>Navbatda: {row.pending}</span>}
                    {row.processing > 0 && <span>Yuborilmoqda: {row.processing}</span>}
                    {row.failed > 0 && <span className="text-mz-danger">Xato: {row.failed}</span>}
                    {row.uncertain > 0 && <span className="text-mz-warning">Tasdiq kelmadi: {row.uncertain}</span>}
                    {row.skipped > 0 && <span>O‘tkazildi: {row.skipped}</span>}
                    {row.cancelledAt && <span>Bekor qilingan{row.cancelled ? " · " + row.cancelled + " ta" : ""}</span>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Card>
  );
}
