"use client";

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
type Row = { id: string; name: string | null; linked: boolean; lastSeenAt: string; username?: string | null; phone?: string | null; eligible?: boolean };
type Audience = { rows: Row[]; total: number; eligibleTotal: number; eligibleCount?: number; size: number; page: number };
type Campaign = { id: string; createdAt: string; summary: string; fileName: string | null; total: number; sent: number; pending: number; failed: number; uncertain: number };
type Selection = { mode: "ALL" } | { mode: "SELECTED"; ids: string[] } | { mode: "FILTERED"; q: string; profile: string };
type RecipientView = "choice" | "registered" | "select";
type Preview = { count: number; digest: string; selection: Selection; requestId: string };

export function AdminTelegramCampaign() {
  const [text, setText] = useState("");
  const [attachment, setAttachment] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [recipientView, setRecipientView] = useState<RecipientView>("choice");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [query, setQuery] = useState("");
  const [profile, setProfile] = useState("all");
  const [sort, setSort] = useState("recent");
  const [consent, setConsent] = useState("ALL");
  const [page, setPage] = useState(1);
  const [audience, setAudience] = useState<Audience | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [queueError, setQueueError] = useState("");
  const [notice, setNotice] = useState("");
  const [history, setHistory] = useState<Campaign[]>([]);
  const [historyRevision, refreshHistory] = useState(0);
  const [listRevision, refreshList] = useState(0);
  const lock = useRef(false);
  const hasPending = history.some(row => row.pending > 0);
  const limit = (attachment ? 1024 : 4096) - unsubscribe.length;

  useEffect(() => {
    const ctrl = new AbortController();
    async function readHistory() {
      try {
        const rows = await apiFetch<Campaign[]>(path, { signal: ctrl.signal, cache: "no-store" });
        if (!ctrl.signal.aborted) {
          setHistory(rows);
          setQueueError("");
        }
      } catch (e) {
        if (!ctrl.signal.aborted) setQueueError(e instanceof Error ? e.message : "Tarix yuklanmadi.");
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
      const params = new URLSearchParams({ q: query.trim(), profile, sort, consent, page: String(page), scope: "registered" });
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
  }, [audienceOpen, recipientView, query, profile, sort, consent, page, listRevision]);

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
    setConsent("ALL");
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

  return (
    <Card>
      <CardHeader title="Telegram orqali reklama" description="Xabar faqat aksiyalarga obuna bo‘lgan mijozlarga yuboriladi. Buyurtma bildirishnomalari o‘zgarmaydi." />
      <div className="grid min-w-0 gap-4 p-4">
        <form className="grid gap-3" onSubmit={event => { event.preventDefault(); openRecipients(); }}>
          <FormField label="Xabar matni" hint={text.trim().length + " / " + limit + " belgi"}>
            {field => <Textarea {...field} rows={4} value={text} onChange={event => {setText(event.target.value); setError("");}} placeholder="Masalan: Bugun lavashga yangi aksiya!" />}
          </FormField>
          <FormField label="Ilova fayli" hint="Ixtiyoriy: PDF, JPG, PNG yoki WebP, 5 MB gacha.">
            {field => <input {...field} key={fileKey} className="w-full max-w-full text-sm" type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp" onChange={event => chooseFile(event.target.files?.[0] ?? null)} />}
          </FormField>
          {attachment ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="break-all">{attachment.name}</span>
              <Button type="button" variant="ghost" onClick={() => { chooseFile(null); setFileKey(n => n + 1); }}>Faylni olib tashlash</Button>
            </div>
          ) : null}
          <div><Button type="submit" disabled={(!text.trim() && !attachment) || text.trim().length > limit}>Yuborish</Button></div>
        </form>
        {!audienceOpen && error ? <p role="alert" className="text-sm text-mz-danger">{error}</p> : null}
        <p role="status" className="text-sm">{notice}</p>
        <div className="grid gap-2 border-t border-mz-border pt-3">
          <h3 className="font-semibold">Yuborish tarixi</h3>
          {queueError ? <p className="text-sm text-mz-danger">{queueError}</p> : null}
          {history.length === 0 && !queueError ? <p className="text-sm text-mz-text-muted">Hali reklama xabari yuborilmagan.</p> : null}
          {history.map(row => (
            <div key={row.id} className="min-w-0 rounded-mz-control border border-mz-border p-2 text-sm">
              <strong className="block truncate">{row.summary || row.fileName || "Reklama xabari"}</strong>
              <span className="block text-mz-text-muted">{new Date(row.createdAt).toLocaleString("uz-UZ")}</span>
              <span>Yuborildi: {row.sent}/{row.total} · Navbatda: {row.pending} · Yuborilmadi: {row.failed} · Natija noma’lum: {row.uncertain}</span>
            </div>
          ))}
        </div>
      </div>
      <Modal
        title={preview ? "Xabarni tasdiqlash" : recipientView === "registered" ? "Ro‘yxatdan o‘tganlar ko‘rigi" : "Qabul qiluvchilar"}
        description={preview ? "Tasdiqlasangiz, xabar yuborish navbatiga tushadi." : "Reklama faqat bunga ruxsat berganlarga yuboriladi."}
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
            <Button variant="secondary" disabled={busy || loading || consent === "NO" || !audience?.eligibleCount} onClick={() => void review({ mode: "FILTERED", q: query.trim(), profile })}>
              Filtrga mos barcha ruxsat etilganlar ({audience?.eligibleCount ?? 0})
            </Button>
            <Button disabled={busy || loading || selected.length === 0} onClick={() => void review({ mode: "SELECTED", ids: selected })}>Tanlanganlarga ({selected.length})</Button>
          </>}
        </>}
      >
        {error ? <p role="alert" className="mb-3 text-sm text-mz-danger">{error}</p> : null}
        {preview ? (
          <div className="grid gap-3 text-sm">
            <p><strong>{preview.count} ta</strong> {preview.selection.mode === "ALL" ? "obunachining barchasiga yuboriladi. Qidiruv va filtrlar bu tanlovga ta’sir qilmaydi." : preview.selection.mode === "FILTERED" ? "filtrga mos ruxsat etilgan foydalanuvchiga yuboriladi." : "tanlangan obunachiga yuboriladi."}</p>
            {text.trim() ? <p className="max-h-44 whitespace-pre-wrap break-words overflow-auto rounded-mz-control border border-mz-border p-3">{text.trim()}</p> : null}
            {attachment ? <p className="break-all">Ilova: {attachment.name}</p> : null}
            <p className="text-mz-text-muted">Xabarda obunani bekor qilish yo‘riqnomasi ham bo‘ladi.</p>
          </div>
        ) : recipientView === "choice" ? (
          <div className="grid gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => { startList(); setRecipientView("registered"); }}>Barcha ro‘yxatdan o‘tganlar</Button>
            <p className="text-sm text-mz-text-muted">Faqat ko‘rish: bu yo‘l orqali xabar yuborilmaydi.</p>
            <Button disabled={busy} onClick={() => void review({ mode: "ALL" })}>Faqat ruxsat etilganlarga</Button>
            <Button variant="secondary" disabled={busy} onClick={() => { startList(); setRecipientView("select"); }}>User tanlash</Button>
          </div>
        ) : (
          <div className="grid gap-3" aria-busy={loading}>
            {audience && <p className="text-sm">
              Jami: {audience.total} · Ruxsat etilgan: {audience.eligibleCount ?? "–"} · Ruxsat bermagan yoki yuborib bo‘lmaydi: {audience.eligibleCount === undefined ? "–" : Math.max(0, audience.total - audience.eligibleCount)}
            </p>}
            {recipientView === "registered" && <p className="text-sm text-mz-text-muted">Bu ro‘yxat faqat ko‘rish uchun. Ruxsat bermaganlarga xabar jo‘natilmaydi.</p>}
            {recipientView === "select" && <p className="text-sm text-mz-text-muted">Qo‘lda tanlangan: {selected.length}. «Filtrga mos barcha» boshqa sahifalardagi ruxsat etilganlarni ham qamrab oladi.</p>}
            <div className="grid gap-2 sm:grid-cols-2">
              <FormField label="Qidiruv">{field => <TextInput {...field} type="search" placeholder="Ism, username, telefon yoki ID" maxLength={96} value={query}
                onChange={event => { startList(); setPage(1); setQuery(event.target.value); }} />}</FormField>
              <FormField label="Profil">{field => <Select {...field} value={profile} onChange={event => {startList(); setPage(1); setProfile(event.target.value);}}>
                <option value="all">Barchasi</option><option value="linked">Ro‘yxatdan o‘tgan</option><option value="unlinked">Bog‘lanmagan</option>
              </Select>}</FormField>
              <FormField label="Reklamaga rozilik">{field => <Select {...field} value={consent}
                onChange={event => { startList(); setPage(1); setConsent(event.target.value); }}>
                <option value="ALL">Barchasi</option><option value="YES">Rozilik bergan</option><option value="NO">Rozilik bermagan</option>
              </Select>}</FormField>
              <FormField label="Saralash">{field => <Select {...field} value={sort} onChange={event => {startList(); setPage(1); setSort(event.target.value);}}>
                <option value="recent">Oxirgi faol</option><option value="older">Avvalgi faol</option><option value="name">Ism bo‘yicha</option>
              </Select>}</FormField>
            </div>
            {loading ? <p role="status">Yuklanmoqda…</p> : null}
            {!loading && audience?.rows.length === 0 ? <p>{audience.eligibleTotal ? "Mos obunachi topilmadi." : "Hozircha obunachi yo‘q. Mijoz botga /reklama_on yuborib obuna bo‘ladi."}</p> : null}
            {error && !loading ? <Button variant="secondary" onClick={() => { startList(); refreshList(n => n + 1); }}>Ro‘yxatni yangilash</Button> : null}
            {audience?.rows.length ? <ul className="grid max-h-72 gap-1 overflow-auto rounded-mz-control border border-mz-border p-2">
              {audience.rows.map(row => (
                <li key={row.id}>
                  <label className="flex min-w-0 cursor-pointer items-center gap-3 rounded-mz-control p-2 hover:bg-mz-surface-sunken">
                    {recipientView === "select" && <input type="checkbox" disabled={busy || row.eligible !== true} checked={row.eligible === true && selected.includes(row.id)} onChange={event => setSelected(current =>
                      event.target.checked ? [...new Set([...current, row.id])] : current.filter(id => id !== row.id))} />}
                    <span className="min-w-0 break-words text-sm">{row.name || "Obunachi " + row.id.slice(-8)}
                      <small className="block break-all text-mz-text-muted">
                        {row.username ? "@" + row.username.replace(/^@/, "") + " · " : ""}{row.phone ? row.phone + " · " : ""}
                        {row.linked ? "Ro‘yxatdan o‘tgan" : "Bog‘lanmagan"} · {new Date(row.lastSeenAt).toLocaleDateString("uz-UZ")}
                      </small>
                      <small className="font-semibold">{row.eligible === true ? "Ruxsat etilgan" : "Yuborib bo‘lmaydi"}</small>
                    </span>
                  </label>
                </li>
              ))}
            </ul> : null}
            {audience ? <div className="flex items-center justify-between gap-2 text-sm">
              <Button variant="ghost" disabled={page <= 1} onClick={() => { startList(); setPage(n => n - 1); }}>Oldingi</Button>
              <span>{page} / {Math.max(1, Math.ceil(audience.total / audience.size))}</span>
              <Button variant="ghost" disabled={page * audience.size >= audience.total} onClick={() => { startList(); setPage(n => n + 1); }}>Keyingi</Button>
            </div> : null}
          </div>
        )}
      </Modal>
    </Card>
  );
}
