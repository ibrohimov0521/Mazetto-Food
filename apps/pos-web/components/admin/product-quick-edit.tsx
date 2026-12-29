"use client";

import { useRef, useState } from "react";
import { apiFetch, SessionExpiredError } from "../../lib/api";
import { Button } from "../admin-ui/button";
import { Modal } from "../admin-ui/modal";

export type QuickProduct = { id: string; name: string; sortOrder: number; isRecommended: boolean; updatedAt: string };
type Draft = { name: string; sortOrder: string; isRecommended: boolean };
type Change = Partial<Pick<QuickProduct, "name" | "sortOrder" | "isRecommended">>;
type Row = { original: QuickProduct; draft: Draft; result?: "saved" | "error"; message?: string };
const labels = { name: "Nomi", sortOrder: "Tartibi", isRecommended: "Tavsiya" } as const;

function changed(row: Row): Change {
  const out: Change = {};
  const { original, draft } = row;
  if (draft.name.trim() !== original.name) out.name = draft.name.trim();
  if (draft.sortOrder !== String(original.sortOrder)) out.sortOrder = Number(draft.sortOrder);
  if (draft.isRecommended !== original.isRecommended) out.isRecommended = draft.isRecommended;
  return out;
}
function invalid(row: Row) {
  return !row.draft.name.trim() || row.draft.name.trim().length > 100 ||
    !/^\d+$/.test(row.draft.sortOrder) || Number(row.draft.sortOrder) > 2147483647 ||
    !Number.isFinite(Date.parse(row.original.updatedAt));
}
function display(value: unknown) { return typeof value === "boolean" ? (value ? "Ha" : "Yo‘q") : String(value); }

export function ProductQuickEdit({ products, onClose, onSaved }: { products: QuickProduct[]; onClose: () => void; onSaved: (ids: string[]) => void }) {
  const [rows, setRows] = useState<Row[]>(() => products.map(original => ({ original: {...original}, draft: { name: original.name, sortOrder: String(original.sortOrder), isRecommended: original.isRecommended } })));
  const [step, setStep] = useState<"edit" | "preview" | "results">("edit");
  const [busy, setBusy] = useState(false);
  const [discard, setDiscard] = useState(false);
  const lock = useRef(false);
  const edits = rows.filter(row => row.result !== "saved").map(row => ({ row, patch: changed(row) })).filter(entry => Object.keys(entry.patch).length > 0);
  const fields = edits.reduce((count, entry) => count + Object.keys(entry.patch).length, 0);
  const invalidRows = edits.filter(entry => invalid(entry.row)).length;
  const saved = rows.filter(row => row.result === "saved").length;
  const errors = rows.filter(row => row.result === "error").length;
  function update(id: string, patch: Partial<Draft>) {
    setRows(current => current.map(row => row.original.id === id && row.result !== "saved" ? { ...row, draft: { ...row.draft, ...patch } } : row));
  }
  function close() {
    if (lock.current) return;
    if (edits.length && step !== "results") setDiscard(true);
    else onClose();
  }
  async function save() {
    if (lock.current || invalidRows || !edits.length) return;
    lock.current = true; setBusy(true);
    const successes: string[] = [];
    try {
      for (const {row, patch} of edits) {
        try {
          await apiFetch("/menu/products/" + encodeURIComponent(row.original.id) + "/quick-edit", {
            method: "PATCH", body: JSON.stringify({expectedUpdatedAt: row.original.updatedAt, ...patch}),
          });
          successes.push(row.original.id);
          setRows(current => current.map(item => item.original.id === row.original.id ? {...item, result:"saved", message:"Saqlandi"} : item));
        } catch (error) {
          setRows(current => current.map(item => item.original.id === row.original.id ? {...item, result:"error", message: error instanceof Error ? error.message : "Saqlab bo‘lmadi"} : item));
          if (error instanceof SessionExpiredError) break;
        }
      }
    } finally {
      lock.current = false; setBusy(false); setStep("results");
      if (successes.length) onSaved(successes);
    }
  }
  return <Modal isOpen title="Tanlangan mahsulotlarni tahrirlash" description="Har bir mahsulot alohida saqlanadi. Narx, variant, qo‘shimcha va buyurtma tarixi o‘zgarmaydi." onClose={close} dismissOnBackdrop={false}
      footer={discard ? <><Button variant="ghost" onClick={() => setDiscard(false)}>Davom etish</Button><Button variant="danger" onClick={onClose}>O‘zgarishlarni bekor qilish</Button></> :
        step === "edit" ? <><Button variant="ghost" onClick={close}>Bekor qilish</Button><Button disabled={!edits.length || invalidRows > 0} onClick={() => setStep("preview")}>O‘zgarishlarni ko‘rish</Button></> :
        step === "preview" ? <><Button variant="ghost" disabled={busy} onClick={() => setStep("edit")}>Orqaga</Button><Button isLoading={busy} onClick={() => void save()}>Tasdiqlash va saqlash</Button></> :
        <><Button variant="ghost" onClick={onClose}>Yopish</Button>{edits.length ? <Button onClick={() => setStep("edit")}>Saqlanmaganlarni ko‘rish</Button> : null}</>}>
    <div className="grid gap-3" data-quick-edit={step}>
      <p role="status" className="rounded-mz-control border border-mz-border p-3 text-sm text-mz-text">{rows.length} ta tanlandi · {edits.length} ta mahsulotda {fields} ta o‘zgarish{saved || errors ? " · " + saved + " saqlandi, " + errors + " xato" : ""}</p>
      {discard ? <p role="alert" className="text-mz-danger">Saqlanmagan o‘zgarishlar yo‘qoladi.</p> : null}
      {invalidRows ? <p role="alert" className="text-mz-danger">Nom, tartib yoki mahsulot versiyasini tekshiring.</p> : null}
      {step === "edit" ? rows.map((row, index) => {
        const patch = changed(row); return <details key={row.original.id} className="rounded-mz-control border border-mz-border bg-mz-surface p-2" open={index === 0 ? true : undefined}>
          <summary className="min-h-11 cursor-pointer p-2 text-sm font-semibold text-mz-text">{row.original.name} {row.result === "saved" ? " · Saqlandi" : Object.keys(patch).length ? " · O‘zgartirildi" : ""}</summary>
          {row.message ? <p role="status" className={row.result === "error" ? "text-mz-danger" : "text-mz-text"}>{row.message}</p> : null}
          <div className="grid gap-2 p-2">
            <label className="grid gap-1 text-sm">Nomi {patch.name !== undefined ? " · O‘zgartirildi" : ""}<input disabled={row.result === "saved"} value={row.draft.name} maxLength={100} onChange={event => update(row.original.id,{name:event.target.value})} className="min-h-11 w-full rounded-mz-control border border-mz-border bg-mz-surface px-2 text-mz-text" /></label>
            <label className="grid gap-1 text-sm">Tartibi {patch.sortOrder !== undefined ? " · O‘zgartirildi" : ""}<input disabled={row.result === "saved"} value={row.draft.sortOrder} inputMode="numeric" onChange={event => update(row.original.id,{sortOrder:event.target.value})} className="min-h-11 w-full rounded-mz-control border border-mz-border bg-mz-surface px-2 text-mz-text" /></label>
            <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" disabled={row.result === "saved"} checked={row.draft.isRecommended} onChange={event => update(row.original.id,{isRecommended:event.target.checked})}/> Tavsiya {patch.isRecommended !== undefined ? " · O‘zgartirildi" : ""}</label>
          </div>
        </details>;
      }) : step === "preview" ? edits.map(({row,patch}) => <section key={row.original.id} className="rounded-mz-control border border-mz-border p-3"><h3 className="font-semibold">{row.original.name}</h3>{Object.entries(patch).map(([key,value])=><p key={key} className="break-words text-sm text-mz-text">{labels[key as keyof Change]}: {display(row.original[key as keyof Change])} → {display(value)}</p>)}</section>) :
        rows.filter(row => row.result || Object.keys(changed(row)).length).map(row => <p key={row.original.id} className="rounded-mz-control border border-mz-border p-3 text-sm">{row.original.name}: {row.message ?? "Yuborilmadi"}</p>)}
    </div>
  </Modal>;
}
