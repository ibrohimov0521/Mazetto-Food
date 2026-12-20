"use client";

import { requestSignal } from "../../lib/request-signal.mjs";


import { Printer } from "lucide-react";
import { useId, useRef, useState } from "react";
import { apiFetch } from "../../lib/api";

type Target = "KITCHEN" | "RECEIPT";
const choices = [
  ["KITCHEN", "Oshxona printeri"],
  ["RECEIPT", "Kassa printeri"],
] as const;

export function ReceiptReprintPicker<T>({
  receiptId, label, buttonClass = "", disabled = false, onQueued,
}: {
  receiptId: string;
  label: string;
  buttonClass?: string;
  disabled?: boolean;
  onQueued?: (receipt: T) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const requestKey = useRef<string | null>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function queue(target: Target, targetLabel: string) {
    if (busy.current || disabled) return;
    busy.current = true;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const key = requestKey.current ??= globalThis.crypto.randomUUID();
      const receipt = await apiFetch<T>(`/receipts/${encodeURIComponent(receiptId)}/reprint`, {
        method: "POST",
        headers: { "Idempotency-Key": key, "Content-Type": "application/json" },
        body: JSON.stringify({ target }),
        signal: requestSignal(12_000),
      });
      requestKey.current = null;
      setNotice(`${targetLabel}: chek navbatga qo‘shildi. Javob bo‘lmasa, printer navbati va Windows ilovasi yangilanganini tekshiring.`);
      setOpen(false);
      requestAnimationFrame(() => trigger.current?.focus());
      onQueued?.(receipt);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Chek navbatga yuborilmadi.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-2">
      <button
        aria-controls={id}
        aria-expanded={open}
        className={buttonClass}
        disabled={disabled || pending}
        onClick={() => { setOpen(!open); setError(""); setNotice(""); }}
        ref={trigger}
        type="button"
      >
        <Printer aria-hidden="true" size={16} />
        {label}
      </button>
      <div aria-label="Qayta chop etish printeri" className="rounded-mz-control border border-mz-border bg-mz-surface p-2" hidden={!open} id={id} role="group">
        <div className="flex flex-wrap gap-2">
          {choices.map(([target, name]) => (
            <button
              className="min-h-11 rounded-mz-control border border-mz-border-strong bg-mz-surface px-3 py-1 text-sm font-semibold text-mz-text focus-visible:outline-2 focus-visible:outline-mz-focus disabled:opacity-60"
              disabled={disabled || pending}
              key={target}
              onClick={() => void queue(target, name)}
              type="button"
            >{name}</button>
          ))}
        </div>
        {pending ? <p className="pt-2 text-sm" role="status">Navbatga yuborilmoqda…</p> : null}
        {error ? <p className="pt-2 text-sm text-mz-danger" role="alert">{error}</p> : null}
      </div>
      {notice ? <p className="text-sm" role="status">{notice}</p> : null}
    </div>
  );
}
