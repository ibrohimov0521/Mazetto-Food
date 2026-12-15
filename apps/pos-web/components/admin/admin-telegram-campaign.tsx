"use client";

import { ArrowLeft, ArrowRight, FileText, Image, ListChecks, Paperclip, Users, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../lib/api";
import { Button } from "../admin-ui/button";
import { Card, CardHeader } from "../admin-ui/card";
import { FormField, Select, Textarea, TextInput } from "../admin-ui/form";
import { Modal } from "../admin-ui/modal";
import styles from "./admin-telegram-campaign.module.css";

const path = "/homepage/telegram-campaigns";
const maxFile = 5 * 1024 * 1024;
const maxVideo = 8 * 1024 * 1024;
const accepted = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "video/mp4"]);
type Row = { id: string; name: string | null; linked: boolean; lastSeenAt: string; username?: string | null; phone?: string | null; eligible?: boolean; ineligibilityReason?: "BOT_BLOCKED" | "MARKETING_DISABLED" | null };
type Audience = { rows: Row[]; total: number; eligibleCount?: number; size: number; page: number };
type Campaign = { id: string; createdAt: string; summary: string; fileName: string | null; cancelledAt: string | null; total: number; sent: number; pending: number; processing: number; failed: number; skipped: number; cancelled: number; uncertain: number };
type QueueStatus = { paused: boolean; cooldownUntil: string | null; updatedAt: string | null; pending: number; processing: number; sent: number; failed: number; skipped: number; cancelled: number; uncertain: number };
type Selection = { mode: "ALL" } | { mode: "SELECTED"; ids: string[] } | { mode: "FILTERED"; q: string; profile: string };
type RecipientView = "choice" | "select";
type Preview = { count: number; digest: string; selection: Selection; requestId: string };

export function AdminTelegramCampaign() {
  const [text, setText] = useState("");
  const [attachment, setAttachment] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [recipientView, setRecipientView] = useState<RecipientView>("choice");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [query, setQuery] = useState("");
  const [profile, setProfile] = useState("all");
  const [sort, setSort] = useState("recent");
  const [page, setPage] = useState(1);
  const [audience, setAudience] = useState<Audience | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [queueError, setQueueError] = useState("");
  const [notice, setNotice] = useState("");
  const [history, setHistory] = useState<Campaign[]>([]);
  const [queue, setQueue] = useState<QueueStatus | null>(null);
  const [queueBusy, setQueueBusy] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<Campaign | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [historyRevision, refreshHistory] = useState(0);
  const [listRevision, refreshList] = useState(0);
  const lock = useRef(false);
  const hasPending = (queue?.pending ?? 0) > 0 || (queue?.processing ?? 0) > 0
    || history.some(row => row.pending > 0 || row.processing > 0);
  const limit = attachment ? 1024 : 4096;

  useEffect(() => {
    const ctrl = new AbortController();
    let timer: number | undefined;
    async function readHistory() {
      const options = { signal: ctrl.signal, cache: "no-store" } as const;
      const [rows, status] = await Promise.allSettled([
        apiFetch<Campaign[]>(path, options),
        apiFetch<QueueStatus>(path + "/queue", options),
      ]);
      if (ctrl.signal.aborted) return;
      if (rows.status === "fulfilled") setHistory(rows.value);
      if (status.status === "fulfilled") setQueue(status.value);
      const failure = rows.status === "rejected" ? rows.reason
        : status.status === "rejected" ? status.reason : null;
      setQueueError(failure instanceof Error ? failure.message : failure ? "Navbat va tarix yuklanmadi." : "");
      if (hasPending) timer = window.setTimeout(readHistory, 2000);
    }
    void readHistory();
    return () => { ctrl.abort(); window.clearTimeout(timer); };
  }, [hasPending, historyRevision]);

  useEffect(() => {
    if (!audienceOpen || recipientView === "choice") return;
    const ctrl = new AbortController();
    const timer = window.setTimeout(async () => {
      const params = new URLSearchParams({ q: query.trim(), profile, sort, page: String(page), scope: "registered" });
      try {
        const rows = await apiFetch<Audience>(path + "/audience?" + params.toString(), {
          signal: ctrl.signal, cache: "no-store",
        });
        if (!ctrl.signal.aborted) setAudience(rows);
      } catch (e) {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : "Ro‘yxat yuklanmadi.");
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 220);
    return () => { ctrl.abort(); window.clearTimeout(timer); };
  }, [audienceOpen, recipientView, query, profile, sort, page, listRevision]);

  function startList() {
    setLoading(true);
    setAudience(null);
    setError("");
  }

  function chooseFile(file: File | null) {
    setError("");
    if (file && (!file.type || file.type === "application/octet-stream") && /\.mp4$/i.test(file.name)) {
      file = new File([file], file.name, { type: "video/mp4", lastModified: file.lastModified });
    }
    const maxBytes = file?.type === "video/mp4" ? maxVideo : maxFile;
    if (file && (!accepted.has(file.type) || !file.size || file.size > maxBytes)) {
      setFileKey(n => n + 1);
      setAttachment(null);
      setError("5 MB gacha PDF, JPG, PNG, WebP yoki 8 MB gacha MP4 tanlang.");
      return;
    }
    setAttachment(file);
  }

  function openRecipients() {
    if ((!text.trim() && !attachment) || text.trim().length > limit) return;
    setQuery("");
    setProfile("all");
    setSort("recent");
    setPage(1);
    setSelected([]);
    setPreview(null);
    setNotice("");
    setRecipientView("choice");
    setError("");
    setAudienceOpen(true);
  }

  async function review(selection: Selection) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await apiFetch<{ count: number; digest: string }>(path + "/preview", {
        method: "POST", body: JSON.stringify(selection),
      });
      setPreview({ ...result, selection, requestId: crypto.randomUUID() });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Qabul qiluvchilar tasdiqlanmadi.");
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  async function send() {
    if (!preview || preview.count <= 0 || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("requestId", preview.requestId);
      form.set("digest", preview.digest);
      form.set("selection", JSON.stringify(preview.selection));
      form.set("body", text.trim());
      if (attachment) form.set("file", attachment);
      await apiFetch<{ id: string }>(path, { method: "POST", body: form });
      setNotice(preview.count + " ta qabul qiluvchi uchun xabar navbatga qo‘yildi.");
      setAudienceOpen(false);
      setPreview(null);
      setSelected([]);
      setAttachment(null);
      setFileKey(n => n + 1);
      setText("");
      refreshHistory(n => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Xabar navbatga qo‘yilmadi.");
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  async function toggleQueue() {
    if (queueBusy) return;
    setQueueBusy(true);
    setQueueError("");
    try {
      const result = await apiFetch<{ paused: boolean; changed: boolean; updatedAt?: string }>(path + "/queue", {
        method: "PATCH", body: JSON.stringify({ paused: !queue?.paused }),
      });
      setQueue(current => current ? { ...current, paused: result.paused, updatedAt: result.updatedAt ?? current.updatedAt } : current);
      setNotice(result.paused ? "Telegram reklama navbati pauzaga qo‘yildi." : "Telegram reklama navbati davom ettirildi.");
      refreshHistory(n => n + 1);
    } catch (e) {
      setQueueError(e instanceof Error ? e.message : "Navbat holatini o‘zgartirib bo‘lmadi.");
    } finally {
      setQueueBusy(false);
    }
  }

  async function confirmCancel() {
    if (!cancelTarget || cancelBusy) return;
    setCancelBusy(true);
    setQueueError("");
    try {
      const result = await apiFetch<{ pendingCancelled: number; inFlight: number }>(
        path + "/" + encodeURIComponent(cancelTarget.id) + "/cancel", { method: "POST" },
      );
      setNotice(result.pendingCancelled + " ta xabar navbatdan olindi."
        + (result.inFlight ? " " + result.inFlight + " ta yuborilayotgan xabar yakunlanishi mumkin." : ""));
      setCancelTarget(null);
      refreshHistory(n => n + 1);
    } catch (e) {
      setQueueError(e instanceof Error ? e.message : "Kampaniyani bekor qilib bo‘lmadi.");
    } finally {
      setCancelBusy(false);
    }
  }

  const cooldown = Boolean(queue?.cooldownUntil && new Date(queue.cooldownUntil).getTime() > Date.now());
  const attachmentKind = attachment?.type === "video/mp4" ? "video" : attachment?.type.startsWith("image/") ? "photo" : "document";
  const AttachmentIcon = attachmentKind === "video" ? Video : attachmentKind === "photo" ? Image : FileText;
  const queueLabel = !queue ? "Yuklanmoqda…" : queue.paused ? "Navbat pauzada" : cooldown ? "Navbat kutmoqda" : "Navbat faol";
  const queueCounts = queue && [
    ["Navbatda", queue.pending],
    ["Yuborilmoqda", queue.processing],
    ["Yuborildi", queue.sent],
  ] as const;

  return (
    <Card>
      <CardHeader title="Telegram orqali reklama" />
      <div className="grid min-w-0 gap-5 px-3 pb-4 pt-3 sm:px-5">
        <form className="grid gap-3" onSubmit={event => { event.preventDefault(); openRecipients(); }}>
          <FormField label="Xabar matni" hint={text.trim().length + " / " + limit + " belgi"}>
            {field => <Textarea {...field} rows={3} value={text} onChange={event => { setText(event.target.value); setError(""); }} placeholder="Aksiya matnini yozing…" />}
          </FormField>
          <input ref={fileInput} key={fileKey} type="file" hidden aria-label="Ilova fayli"
            accept="application/pdf,image/jpeg,image/png,image/webp,video/mp4,.mp4"
            onChange={event => chooseFile(event.target.files?.[0] ?? null)} />
          {attachment && (
            <div className="flex items-center gap-2 rounded-mz-control border border-mz-border bg-mz-surface-sunken p-2 text-sm">
              <AttachmentIcon size={18} className="shrink-0 text-mz-text-muted" aria-hidden="true" />
              <span className="min-w-0 flex-1 break-all" role="status">{attachment.name}</span>
              <Button size="sm" variant="ghost" aria-label="Faylni olib tashlash"
                onClick={() => { chooseFile(null); setFileKey(n => n + 1); }}>Olib tashlash</Button>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="ghost" aria-describedby="campaign-file-hint" onClick={() => fileInput.current?.click()}>
              <Paperclip size={16} aria-hidden="true" />
              Fayl biriktirish
            </Button>
            <Button type="submit" className="grow sm:grow-0" disabled={(!text.trim() && !attachment) || text.trim().length > limit}>
              Qabul qiluvchilar
              <ArrowRight size={16} aria-hidden="true" />
            </Button>
          </div>
          <p id="campaign-file-hint" className="text-xs text-mz-text-muted">Rasm yoki PDF: 5 MB gacha. MP4 video: 8 MB gacha.</p>
        </form>
        {!audienceOpen && error ? <p role="alert" className="text-sm text-mz-danger">{error}</p> : null}
        {notice && <p role="status" className="rounded-mz-control bg-mz-success-bg px-3 py-2 text-sm text-mz-success">{notice}</p>}
        <section aria-label="Telegram navbati" className="grid gap-3 border-t border-mz-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold">Yuborish navbati</h3>
              <p className={queue?.paused || cooldown ? "text-xs text-mz-warning" : "text-xs text-mz-success"}>{queueLabel}</p>
            </div>
            <Button size="sm" variant={queue?.paused ? "secondary" : "ghost"} isLoading={queueBusy} disabled={!queue} onClick={() => void toggleQueue()}>
              {queue?.paused ? "Navbatni davom ettirish" : "Navbatni pauza qilish"}
            </Button>
          </div>
          {queue?.cooldownUntil && cooldown && !queue.paused && (
            <p className="text-sm text-mz-warning">
              Navbat {new Date(queue.cooldownUntil).toLocaleTimeString("uz-UZ")} da davom etadi.
            </p>
          )}
          {queueCounts && (
            <dl className="grid grid-cols-3 divide-x divide-mz-border rounded-mz-control border border-mz-border bg-mz-surface-sunken">
              {queueCounts.map(([label, value]) => (
                <div key={label} className="min-w-0 px-2 py-2 text-center sm:px-4">
                  <dt className="text-xs text-mz-text-muted">{label}<span className="sr-only">: </span></dt>
                  <dd className="text-lg font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {!!queue?.uncertain && <p className="rounded-mz-control bg-mz-warning-bg px-3 py-2 text-xs text-mz-warning">
            {queue.uncertain} ta xabar uchun yetkazish tasdig‘i kelmadi. Tafsilotlar tarixda.
          </p>}
          {queueError && <p role="alert" className="text-sm text-mz-danger">{queueError}</p>}
        </section>
        <section aria-label="Kampaniyalar tarixi" className="grid gap-2">
          <h3 className="font-semibold">Kampaniyalar tarixi</h3>
          {history.length === 0 && !queueError && <p className="py-2 text-sm text-mz-text-muted">Hali reklama xabari yuborilmagan.</p>}
          {history.length > 0 && (
            <ul className="divide-y divide-mz-border rounded-mz-control border border-mz-border">
              {history.map(row => (
                <li key={row.id} className="grid gap-2 px-3 py-3 text-sm">
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0">
                      <strong className="block truncate">{row.summary || row.fileName || "Reklama xabari"}</strong>
                      <time className="text-xs text-mz-text-muted" dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleString("uz-UZ")}</time>
                    </div>
                    <span className="shrink-0 rounded-full bg-mz-surface-sunken px-2 py-1 text-xs font-medium tabular-nums">
                      {row.sent}/{row.total} yuborildi
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    {row.pending > 0 && <span>Navbatda: {row.pending}</span>}
                    {row.processing > 0 && <span>Yuborilmoqda: {row.processing}</span>}
                    {row.failed > 0 && <span className="text-mz-danger">Xato: {row.failed}</span>}
                    {row.uncertain > 0 && <span className="text-mz-warning">Tasdiq kelmadi: {row.uncertain}</span>}
                    {row.skipped > 0 && <span className="text-mz-text-muted">O‘tkazildi: {row.skipped}</span>}
                    {row.cancelledAt && <span className="text-mz-text-muted">Bekor qilingan{row.cancelled ? " · " + row.cancelled + " ta" : ""}</span>}
                    {!row.cancelledAt && (row.pending > 0 || row.processing > 0) && (
                      <button type="button" className="min-h-9 font-semibold text-mz-danger underline-offset-2 hover:underline"
                        disabled={cancelBusy} onClick={() => setCancelTarget(row)}>Kampaniyani bekor qilish</button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <div className={styles.sheet}>
        <Modal
          title={preview ? "Xabarni tasdiqlash" : "Qabul qiluvchilar"}
          isOpen={audienceOpen}
          dismissOnBackdrop={false}
          onClose={() => { if (!lock.current) { setAudienceOpen(false); setError(""); } }}
          footer={preview ? (
            <div className="grid w-full grid-cols-[auto_1fr] gap-2">
              <Button variant="ghost" disabled={busy} onClick={() => { setPreview(null); setError(""); }}>
                Ro‘yxatga qaytish
              </Button>
              <Button data-keyboard-primary isLoading={busy} disabled={preview.count <= 0} onClick={() => void send()}>
                Tasdiqlash va yuborish ({preview.count})
              </Button>
            </div>
          ) : recipientView === "select" ? (
            <div className="grid w-full grid-cols-2 gap-2">
              <Button variant={selected.length > 0 ? "ghost" : "primary"} size="lg" className="px-2"
                disabled={busy || loading || !audience?.eligibleCount} onClick={() => void review({ mode: "FILTERED", q: query.trim(), profile })}>
                Filtr bo‘yicha yuborish ({audience?.eligibleCount ?? 0})
              </Button>
              <Button variant={selected.length > 0 ? "primary" : "ghost"} size="lg" className="px-2"
                disabled={busy || loading || selected.length === 0} onClick={() => void review({ mode: "SELECTED", ids: selected })}>
                Tanlanganlarga ({selected.length})
              </Button>
            </div>
          ) : undefined}
        >
          {error && <p role="alert" className="mb-3 rounded-mz-control bg-mz-danger-bg px-3 py-2 text-sm text-mz-danger">{error}</p>}
          {preview ? (
            <div className="grid gap-3 text-sm">
              <p className="rounded-mz-control bg-mz-surface-sunken px-3 py-2">
                <strong>{preview.count} ta</strong> {preview.selection.mode === "ALL" ? "qabul qiluvchiga yuboriladi." : preview.selection.mode === "FILTERED" ? "filtrga mos qabul qiluvchiga yuboriladi." : "tanlangan qabul qiluvchiga yuboriladi."}
              </p>
              <div className="grid gap-2 overflow-hidden rounded-mz-control border border-mz-border p-3">
                {text.trim() && <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{text.trim()}</p>}
                {attachment && <p className="flex items-start gap-2 break-all text-mz-text-muted">
                  <AttachmentIcon size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>Ilova: {attachment.name}</span>
                </p>}
              </div>
            </div>
          ) : recipientView === "choice" ? (
            <div className="grid gap-2">
              <Button size="lg" className="justify-start" data-keyboard-primary isLoading={busy} onClick={() => void review({ mode: "ALL" })}>
                <Users size={18} aria-hidden="true" />
                Bot auditoriyasi
              </Button>
              <Button size="lg" variant="ghost" className="justify-start" disabled={busy}
                onClick={() => { startList(); setRecipientView("select"); }}>
                <ListChecks size={18} aria-hidden="true" />
                Foydalanuvchilarni tanlash
              </Button>
            </div>
          ) : (
            <div className="grid min-w-0 gap-3" aria-busy={loading}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button type="button" className="inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-mz-accent-strong"
                  disabled={busy} onClick={() => { setRecipientView("choice"); setError(""); }}>
                  <ArrowLeft size={16} aria-hidden="true" /> Auditoriya
                </button>
                <span className="text-xs tabular-nums text-mz-text-muted">
                  {audience ? (audience.eligibleCount ?? 0) + "/" + audience.total + " yuborish mumkin · " : ""}
                  {selected.length} tanlangan
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="col-span-2">
                  <FormField label="Qidiruv">{field => <TextInput {...field} type="search" placeholder="Ism, username, telefon yoki ID" maxLength={96} value={query}
                    onChange={event => { startList(); setPage(1); setQuery(event.target.value); }} />}</FormField>
                </div>
                <FormField label="Profil">{field => <Select {...field} value={profile} onChange={event => { startList(); setPage(1); setProfile(event.target.value); }}>
                  <option value="all">Barchasi</option>
                  <option value="linked">Ro‘yxatdan o‘tgan</option>
                  <option value="unlinked">Bog‘lanmagan</option>
                </Select>}</FormField>
                <FormField label="Saralash">{field => <Select {...field} value={sort} onChange={event => { startList(); setPage(1); setSort(event.target.value); }}>
                  <option value="recent">Oxirgi faol</option>
                  <option value="older">Avvalgi faol</option>
                  <option value="name">Ism bo‘yicha</option>
                </Select>}</FormField>
              </div>
              {loading && <p role="status" className="py-2 text-sm text-mz-text-muted">Ro‘yxat yuklanmoqda…</p>}
              {!loading && audience?.rows.length === 0 && <p className="py-2 text-sm text-mz-text-muted">Foydalanuvchilar topilmadi.</p>}
              {error && !loading && <Button variant="ghost" onClick={() => { startList(); refreshList(n => n + 1); }}>Ro‘yxatni yangilash</Button>}
              {!!audience?.rows.length && (
                <ul className="divide-y divide-mz-border overflow-hidden rounded-mz-control border border-mz-border">
                  {audience.rows.map(row => {
                    const selectable = row.eligible === true;
                    const checked = selectable && selected.includes(row.id);
                    const reason = row.ineligibilityReason === "BOT_BLOCKED" ? "Bot bloklangan"
                      : row.ineligibilityReason === "MARKETING_DISABLED" ? "Reklama o‘chirilgan" : "Tanlab bo‘lmaydi";
                    const detail = [row.username && "@" + row.username.replace(/^@/, ""), row.phone,
                      row.linked ? "Profil ulangan" : "Profil ulanmagan"].filter(Boolean).join(" · ");
                    return (
                      <li key={row.id}>
                        <label className={"flex min-h-12 min-w-0 items-center gap-3 px-3 py-2.5 transition " +
                          (checked ? "bg-mz-success-bg" : selectable ? "cursor-pointer hover:bg-mz-surface-sunken" : "cursor-not-allowed")}>
                          <input type="checkbox" className="h-4 w-4 shrink-0 accent-mz-accent-strong"
                            disabled={busy || !selectable} checked={checked} onChange={event => setSelected(current =>
                              event.target.checked ? [...new Set([...current, row.id])] : current.filter(id => id !== row.id))} />
                          <span className="min-w-0 text-sm">
                            <span className="block break-words font-medium">{row.name || "Foydalanuvchi " + row.id.slice(-8)}</span>
                            <small className="block break-words text-xs text-mz-text-muted">{detail}</small>
                            {!selectable && <small className="block text-xs text-mz-warning">{reason}</small>}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
              {audience && audience.total > audience.size && (
                <div className="flex items-center justify-between gap-2 text-sm">
                  <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => { startList(); setPage(n => n - 1); }}>Oldingi</Button>
                  <span className="tabular-nums">{page} / {Math.ceil(audience.total / audience.size)}</span>
                  <Button size="sm" variant="ghost" disabled={page * audience.size >= audience.total} onClick={() => { startList(); setPage(n => n + 1); }}>Keyingi</Button>
                </div>
              )}
            </div>
          )}
        </Modal>
      </div>
      <Modal
        title="Kampaniyani bekor qilish"
        description="Navbatdagi yuborilmagan xabarlar bekor qilinadi. Ayni vaqtda yuborilayotgan xabar tugashi mumkin."
        isOpen={!!cancelTarget}
        dismissOnBackdrop={!cancelBusy}
        onClose={() => { if (!cancelBusy) setCancelTarget(null); }}
        footer={<>
          <Button variant="ghost" disabled={cancelBusy} onClick={() => setCancelTarget(null)}>Ortga qaytish</Button>
          <Button disabled={cancelBusy} onClick={() => void confirmCancel()}>{cancelBusy ? "Bekor qilinmoqda…" : "Ha, kampaniyani bekor qilish"}</Button>
        </>}
      >
        {cancelTarget ? <p className="break-words text-sm">{cancelTarget.summary || cancelTarget.fileName || "Reklama xabari"} — {cancelTarget.pending} ta navbatda, {cancelTarget.processing} ta yuborilmoqda.</p> : null}
      </Modal>
    </Card>
  );
}
