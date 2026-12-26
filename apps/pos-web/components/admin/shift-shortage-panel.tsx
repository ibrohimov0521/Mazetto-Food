"use client";

import { useRef, useState } from "react";
import { apiFetch } from "../../lib/api";
import { formatDateTime, formatMoney } from "../../lib/order-display";
import { useApiResource } from "../../lib/use-api-resource";
import { Button } from "../admin-ui/button";
import { Card, CardBody, CardHeader } from "../admin-ui/card";
import { FormField, Select, TextInput } from "../admin-ui/form";

type Kind = "CASH_RECEIVED" | "ACCOUNTING_ERROR";
type Summary = {
  original: string; cash: string; accounting: string; remaining: string;
  receivers: {id: string; shiftNumber: number; employee: {firstName: string; lastName?: string | null}}[];
  history: {id: string; kind: Kind; amount: string; reason: string; createdAt: string; actor: string | null; receivingShiftNumber: number | null}[];
};
export function ShiftShortagePanel({ shiftId, onUpdated }: { shiftId: string; onUpdated: () => void }) {
  const route = `/shifts/${encodeURIComponent(shiftId)}/shortage`;
  const { data, isLoading, error, reloadAndWait } = useApiResource(() => apiFetch<Summary>(route), [route], "Kamomad ma’lumotini yuklab bo‘lmadi.");
  const [kind, setKind] = useState<Kind>("CASH_RECEIVED");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [receiver, setReceiver] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [saved, setSaved] = useState("");
  const locked = useRef(false);
  const attempt = useRef<{signature: string; key: string} | null>(null);
  const cash = kind === "CASH_RECEIVED";
  const valid = Boolean(data && /^[0-9]{1,10}(?:\.[0-9]{1,2})?$/.test(amount) && Number(amount) > 0 &&
    Number(amount) <= Number(data.remaining) && reason.trim().length >= 5 && (!cash || (confirm && data.receivers.some(row => row.id === receiver))));
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!valid || locked.current || isLoading || error) return;
    locked.current = true; setBusy(true); setSubmitError(""); setSaved("");
    const payload = { kind, amount, reason: reason.trim(), ...(cash ? { receivingShiftId: receiver, confirmCashReceived: true } : {}) };
    const signature = JSON.stringify(payload);
    const key = attempt.current?.signature === signature ? attempt.current.key : globalThis.crypto.randomUUID();
    attempt.current = {signature, key};
    try {
      await apiFetch<Summary>(route, { method: "POST", body: JSON.stringify({ ...payload, requestKey: key }) });
      attempt.current = null; setAmount(""); setReason(""); setReceiver(""); setConfirm(false);
      setSaved("Kamomad qoplamasi saqlandi. Asl smena hisoboti o‘zgarmadi.");
      await reloadAndWait(); onUpdated();
    } catch (caught) {
      setSubmitError(caught instanceof Error ? caught.message : "Saqlanmadi. Qayta urinib ko‘ring.");
      // If the response was lost, refresh the visible history before a retry.
      await reloadAndWait(); onUpdated();
    } finally { locked.current = false; setBusy(false); }
  }
  return <Card>
    <CardHeader title="Kamomadni qoplash" description="Yopilgan smena va savdo hisoboti o‘zgarmaydi. Har bir tuzatish tarixda qoladi." />
    <CardBody>
      {isLoading && !data ? <p role="status">Yuklanmoqda…</p> : error ? <div className="grid gap-2"><p role="alert" className="text-mz-danger">{error}</p><Button size="sm" variant="secondary" onClick={() => void reloadAndWait()}>Qayta yuklash</Button></div> : data && <div className="grid gap-3">
        <dl className="grid grid-cols-2 gap-2 rounded-mz-control border border-mz-border bg-mz-surface-sunken p-3 text-sm">
          <dt>Asl kamomad</dt><dd className="text-right font-semibold text-mz-danger">{formatMoney(data.original)}</dd>
          <dt>Naqd qoplandi</dt><dd className="text-right font-semibold">{formatMoney(data.cash)}</dd>
          <dt>Hisob xatosi tuzatildi</dt><dd className="text-right font-semibold">{formatMoney(data.accounting)}</dd>
          <dt>Qolgan kamomad</dt><dd className={`text-right font-semibold ${Number(data.remaining) > 0 ? "text-mz-danger" : "text-mz-success"}`}>{formatMoney(data.remaining)}</dd>
        </dl>
        {Number(data.remaining) > 0 && <form className="grid gap-3" onSubmit={submit}>
          <FormField label="Qoplash turi" required>{props => <Select {...props} disabled={busy} value={kind} onChange={event => {setKind(event.target.value as Kind);setConfirm(false);setReceiver("");}}>
            <option value="CASH_RECEIVED">Haqiqiy naqd pul olindi</option>
            <option value="ACCOUNTING_ERROR">Hisob xatosi tasdiqlandi (naqd olinmadi)</option>
          </Select>}</FormField>
          {cash && <FormField label="Pulni olgan ochiq kassa smenasi" required>{props => <Select {...props} disabled={busy} value={receiver} onChange={event => {setReceiver(event.target.value);setConfirm(false);}}>
            <option value="">{data.receivers.length ? "Smenani tanlang" : "Filialda ochiq kassir smenasi yo‘q"}</option>
            {data.receivers.map(row => <option key={row.id} value={row.id}>#{row.shiftNumber} · {row.employee.firstName} {row.employee.lastName || ""}</option>)}
          </Select>}</FormField>}
          <FormField label="Qoplanadigan summa (so‘m)" required>{props => <TextInput {...props} disabled={busy} inputMode="decimal" type="number" min="0.01" step="0.01" max={data.remaining} value={amount} onChange={event => {setAmount(event.target.value);setConfirm(false);}} />}</FormField>
          <FormField label={cash ? "Sabab va kimdan olindi" : "Hisob xatosining sababi va dalil"} required>{props => <TextInput {...props} disabled={busy} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />}</FormField>
          {cash && <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirm} disabled={busy} onChange={event => setConfirm(event.target.checked)} /> Pul haqiqatan sanab olindi. Joriy smenaga kirim qilinadi, savdo emas.</label>}
          {!cash && <p className="text-sm text-mz-text-muted">Bu faqat tasdiqlangan hisob xatosini qoplaydi. Kassaga pul kirimi yozilmaydi.</p>}
          <Button type="submit" disabled={!valid || isLoading || busy} isLoading={busy}>Qoplamani tasdiqlash</Button>
        </form>}
        {submitError && <p role="alert" className="text-mz-danger">{submitError}</p>}
        {saved && <p role="status" className="text-mz-success">{saved}</p>}
        {data.history.length > 0 && <div className="grid gap-2"><h3 className="text-sm font-semibold">Qoplash tarixi</h3>{data.history.map(row => <div key={row.id} className="grid gap-1 border-t border-mz-border py-2 text-sm">
          <div className="flex justify-between gap-2"><strong>{row.kind === "CASH_RECEIVED" ? "Naqd qoplandi" : "Hisob xatosi"}</strong><strong>{formatMoney(row.amount)}</strong></div>
          <span>{row.reason}</span><span className="text-mz-text-muted">{formatDateTime(row.createdAt)} · {row.actor ?? "Administrator"}{row.receivingShiftNumber ? ` · #${row.receivingShiftNumber} smena` : ""}</span>
        </div>)}</div>}
      </div>}
    </CardBody>
  </Card>;
}
