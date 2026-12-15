"use client";

import { Paperclip } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../lib/api";
import { Button } from "../admin-ui/button";
import { Card, CardHeader } from "../admin-ui/card";
import { FormField, Select, Textarea, TextInput } from "../admin-ui/form";
import { Modal } from "../admin-ui/modal";

const path = "/homepage/telegram-campaigns";
const maxFile = 5 * 1024 * 1024;
const accepted = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
const unsubscribe = "\n\nReklamani to‘xtatish: /reklama_off";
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
  const limit = (attachment ? 1024 : 4096) - unsubscribe.length;

  useEffect(() => {
    const ctrl = new AbortController();
    async function readHistory() {
      try {
        const rows = await apiFetch<Campaign[]>(path, { signal: ctrl.signal, cache: "no-store" });
        if (!ctrl.signal.aborted) setHistory(rows);
      } catch (e) {
        if (!ctrl.signal.aborted) setQueueError(e instanceof Error ? e.message : "Tarix yuklanmadi.");
      }
      try {
        const status = await apiFetch<QueueStatus>(path + "/queue", { signal: ctrl.signal, cache: "no-store" });
        if (!ctrl.signal.aborted) {
          setQueue(status);
          setQueueError("");
        }
      } catch (e) {
        if (!ctrl.signal.aborted) setQueueError(e instanceof Error ? e.message : "Navbat holati yuklanmadi.");
      }
    }
    void readHistory();
    const timer = hasPending ? window.setInterval(readHistory, 6000) : undefined;
    return () => { ctrl.abort(); window.clearInterval(timer); };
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
    if (file && (!accepted.has(file.type) || !file.size || file.size > maxFile)) {
      setFileKey(n => n + 1);
      setAttachment(null);
      setError("5 MB gacha PDF, JPG, PNG yoki WebP fayl tanlang.");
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

  return (
    <Card>
      <CardHeader title="Telegram orqali reklama" description="Xabar va ilova tayyorlang, keyin qabul qiluvchilarni tanlang." />
      <div className="grid min-w-0 gap-4 p-4">
        <form className="grid gap-3" onSubmit={event => { event.preventDefault(); openRecipients(); }}>
          <FormField label="Xabar matni" hint={text.trim().length + " / " + limit + " belgi"}>
            {field => <Textarea {...field} rows={4} value={text} onChange={event => {setText(event.target.value); setError("");}} placeholder="Masalan: Bugun lavashga yangi aksiya!" />}
          </FormField>
          <div className="grid gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <input ref={fileInput} key={fileKey} type="file" hidden aria-label="Ilova fayli"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                onChange={event => chooseFile(event.target.files?.[0] ?? null)} />
              <Button type="button" variant="secondary" aria-describedby="campaign-file-hint"
                onClick={() => fileInput.current?.click()}>
                <Paperclip size={16} aria-hidden="true" />
                Fayl biriktirish
              </Button>
              {attachment ? (
                <>
                  <span className="min-w-0 break-all text-sm" role="status">{attachment.name}</span>
                  <Button type="button" variant="ghost" onClick={() => { chooseFile(null); setFileKey(n => n + 1); }}>Faylni olib tashlash</Button>
                </>
              ) : null}
            </div>
            <p id="campaign-file-hint" className="text-xs text-mz-muted">Ixtiyoriy: PDF, JPG, PNG yoki WebP, 5 MB gacha.</p>
          </div>
          <div><Button type="submit" disabled={(!text.trim() && !attachment) || text.trim().length > limit}>Yuborish</Button></div>
        </form>
        {!audienceOpen && error ? <p role="alert" className="text-sm text-mz-danger">{error}</p> : null}
        <p role="status" className="text-sm">{notice}</p>
        <div className="grid gap-2 border-t border-mz-border pt-3">
          <h3 className="font-semibold">Telegram navbati va yuborish tarixi</h3>
          <div className="grid gap-3 rounded-mz-control border border-mz-border bg-mz-surface-sunken p-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <strong>{queue ? queue.paused ? "Navbat pauzada" : "Navbat faol" : "Navbat holati yuklanmoqda…"}</strong>
                <p className="text-sm text-mz-text-muted">
                  {queue?.paused ? "Yangi xabarlar yuborilmaydi; davom ettirishni istalgan payt bosishingiz mumkin."
                    : queue?.cooldownUntil && new Date(queue.cooldownUntil).getTime() > Date.now()
                      ? "Telegram cheklovi sabab navbat " + new Date(queue.cooldownUntil).toLocaleTimeString("uz-UZ") + " gacha kutmoqda."
                      : "Xabarlar eski kampaniyadan boshlab ketma-ket yuboriladi."}
                </p>
              </div>
              <Button variant={queue?.paused ? "secondary" : "ghost"} disabled={!queue || queueBusy} onClick={() => void toggleQueue()}>
                {queueBusy ? "Saqlanmoqda…" : queue?.paused ? "Navbatni davom ettirish" : "Navbatni pauza qilish"}
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
              <span>Navbatda: <strong>{queue?.pending ?? "—"}</strong></span>
              <span>Yuborilmoqda: <strong>{queue?.processing ?? "—"}</strong></span>
              <span>Yuborildi: <strong>{queue?.sent ?? "—"}</strong></span>
              <span>Xatolik: <strong>{queue?.failed ?? "—"}</strong></span>
              <span>O‘tkazib yuborildi: <strong>{queue?.skipped ?? "—"}</strong></span>
              <span>Bekor qilindi: <strong>{queue?.cancelled ?? "—"}</strong></span>
              <span>Natija noma’lum: <strong>{queue?.uncertain ?? "—"}</strong></span>
            </div>
          </div>
          {queueError ? <p role="alert" className="text-sm text-mz-danger">{queueError}</p> : null}
          {history.length === 0 && !queueError ? <p className="text-sm text-mz-text-muted">Hali reklama xabari yuborilmagan.</p> : null}
          {history.map(row => (
            <div key={row.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-mz-control border border-mz-border p-2 text-sm">
              <div className="min-w-0">
                <strong className="block truncate">{row.summary || row.fileName || "Reklama xabari"}</strong>
                <span className="block text-mz-text-muted">{new Date(row.createdAt).toLocaleString("uz-UZ")}</span>
                <span>Yuborildi: {row.sent}/{row.total} · Navbatda: {row.pending} · Jarayonda: {row.processing} · Yuborilmadi: {row.failed} · O‘tkazildi: {row.skipped} · Bekor qilindi: {row.cancelled} · Natija noma’lum: {row.uncertain}</span>
              </div>
              {!row.cancelledAt && (row.pending > 0 || row.processing > 0) ? (
                <Button type="button" variant="ghost" disabled={cancelBusy} onClick={() => setCancelTarget(row)}>Kampaniyani bekor qilish</Button>
              ) : row.cancelledAt ? <span className="text-mz-text-muted">Bekor qilingan</span> : null}
            </div>
          ))}
        </div>
      </div>
      <Modal
        title={preview ? "Xabarni tasdiqlash" : "Qabul qiluvchilar"}
        description={preview ? "Tasdiqlasangiz, xabar yuborish navbatiga tushadi." : "Tasdiqlashdan oldin yuboriladigan xabarlar soni ko‘rsatiladi."}
        isOpen={audienceOpen}
        dismissOnBackdrop={false}
        onClose={() => { if (!lock.current) { setAudienceOpen(false); setError(""); } }}
        footer={preview ? <>
          <Button variant="ghost" disabled={busy} onClick={() => { setPreview(null); setError(""); }}>Ro‘yxatga qaytish</Button>
          <Button disabled={busy || preview.count <= 0} onClick={() => void send()}>{busy ? "Navbatga qo‘yilmoqda…" : "Tasdiqlash va yuborish (" + preview.count + ")"}</Button>
        </> : <>
          <Button variant="ghost" disabled={busy} onClick={() => { setAudienceOpen(false); setError(""); }}>Bekor qilish</Button>
          {recipientView !== "choice" && <Button variant="ghost" disabled={busy} onClick={() => { setRecipientView("choice"); setError(""); }}>Qabul qiluvchi tanloviga qaytish</Button>}
          {recipientView === "select" && <>
            <Button variant="secondary" disabled={busy || loading || !audience?.eligibleCount} onClick={() => void review({ mode: "FILTERED", q: query.trim(), profile })}>
              Filtr bo‘yicha yuborish ({audience?.eligibleCount ?? 0})
            </Button>
            <Button disabled={busy || loading || selected.length === 0} onClick={() => void review({ mode: "SELECTED", ids: selected })}>Tanlanganlarga ({selected.length})</Button>
          </>}
        </>}
      >
        {error ? <p role="alert" className="mb-3 text-sm text-mz-danger">{error}</p> : null}
        {preview ? (
          <div className="grid gap-3 text-sm">
            <p><strong>{preview.count} ta</strong> {preview.selection.mode === "ALL" ? "qabul qiluvchiga yuboriladi. Qidiruv va filtrlar bu tanlovga ta’sir qilmaydi." : preview.selection.mode === "FILTERED" ? "filtrga mos qabul qiluvchiga yuboriladi." : "tanlangan qabul qiluvchiga yuboriladi."}</p>
            {text.trim() ? <p className="max-h-44 whitespace-pre-wrap break-words overflow-auto rounded-mz-control border border-mz-border p-3">{text.trim()}</p> : null}
            {attachment ? <p className="break-all">Ilova: {attachment.name}</p> : null}

          </div>
        ) : recipientView === "choice" ? (
          <div className="grid gap-2">

            <Button disabled={busy} onClick={() => void review({ mode: "ALL" })}>Bot auditoriyasi</Button>
            <Button variant="secondary" disabled={busy} onClick={() => { startList(); setRecipientView("select"); }}>Foydalanuvchilarni tanlash</Button>
          </div>
        ) : (
          <div className="grid gap-3" aria-busy={loading}>
            {audience && <p className="text-sm">
              Topildi: {audience.total} · Yuborish mumkin: {audience.eligibleCount ?? "–"}
            </p>}

            {recipientView === "select" && <p className="text-sm text-mz-text-muted">Qo‘lda tanlangan: {selected.length}. Filtr bo‘yicha yuborishda boshqa sahifalardagi natijalar ham hisobga olinadi.</p>}
            <p className="text-xs text-mz-text-muted">Botga /start yuborgan foydalanuvchilar tanlanadi. /reklama_off bilan reklama o‘chirilgan yoki bot bloklangan bo‘lsa, tanlab bo‘lmaydi. Mijoz profiliga ulanmaganlik tanlashga to‘sqinlik qilmaydi.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <FormField label="Qidiruv">{field => <TextInput {...field} type="search" placeholder="Ism, username, telefon yoki ID" maxLength={96} value={query}
                onChange={event => { startList(); setPage(1); setQuery(event.target.value); }} />}</FormField>
              <FormField label="Profil">{field => <Select {...field} value={profile} onChange={event => {startList(); setPage(1); setProfile(event.target.value);}}>
                <option value="all">Barchasi</option><option value="linked">Ro‘yxatdan o‘tgan</option><option value="unlinked">Bog‘lanmagan</option>
              </Select>}</FormField>

              <FormField label="Saralash">{field => <Select {...field} value={sort} onChange={event => {startList(); setPage(1); setSort(event.target.value);}}>
                <option value="recent">Oxirgi faol</option><option value="older">Avvalgi faol</option><option value="name">Ism bo‘yicha</option>
              </Select>}</FormField>
            </div>
            {loading ? <p role="status">Yuklanmoqda…</p> : null}
            {!loading && audience?.rows.length === 0 ? <p>Foydalanuvchilar topilmadi.</p> : null}
            {error && !loading ? <Button variant="secondary" onClick={() => { startList(); refreshList(n => n + 1); }}>Ro‘yxatni yangilash</Button> : null}
            {audience?.rows.length ? <ul className="grid max-h-72 gap-1 overflow-auto rounded-mz-control border border-mz-border p-2">
              {audience.rows.map(row => {
                const selectable = row.eligible === true;
                const reason = row.ineligibilityReason === "BOT_BLOCKED"
                  ? "Bot bloklangan. Foydalanuvchi botni ochib /start yuborsin."
                  : row.ineligibilityReason === "MARKETING_DISABLED"
                    ? "Reklama o‘chirilgan. Qayta yoqish uchun /reklama_on yuborsin."
                    : "Tanlab bo‘lmaydi. Bot holatini yangilang.";
                return (
                  <li key={row.id}>
                    <label className={"flex min-w-0 items-center gap-3 rounded-mz-control p-2 hover:bg-mz-surface-sunken " + (selectable ? "cursor-pointer" : "cursor-not-allowed")}>
                      {recipientView === "select" && <input type="checkbox" disabled={busy || !selectable} checked={selectable && selected.includes(row.id)} onChange={event => setSelected(current =>
                        event.target.checked ? [...new Set([...current, row.id])] : current.filter(id => id !== row.id))} />}
                      <span className="min-w-0 break-words text-sm">{row.name || "Foydalanuvchi " + row.id.slice(-8)}
                        <small className="block break-all text-mz-text-muted">
                          {row.username ? "@" + row.username.replace(/^@/, "") + " · " : ""}{row.phone ? row.phone + " · " : ""}
                          {row.linked ? "Mijoz profiliga ulangan" : "Mijoz profiliga ulanmagan"} · {new Date(row.lastSeenAt).toLocaleDateString("uz-UZ")}
                        </small>
                        <small className={"mt-1 block " + (selectable ? "text-mz-text-muted" : "text-mz-danger")}>
                          {selectable ? "Reklama yuborish mumkin" : reason}
                        </small>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul> : null}
            {audience ? <div className="flex items-center justify-between gap-2 text-sm">
              <Button variant="ghost" disabled={page <= 1} onClick={() => { startList(); setPage(n => n - 1); }}>Oldingi</Button>
              <span>{page} / {Math.max(1, Math.ceil(audience.total / audience.size))}</span>
              <Button variant="ghost" disabled={page * audience.size >= audience.total} onClick={() => { startList(); setPage(n => n + 1); }}>Keyingi</Button>
            </div> : null}
          </div>
        )}
      </Modal>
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
