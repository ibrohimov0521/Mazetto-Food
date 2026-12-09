import { useRef, useState, type FormEvent } from "react";
import { apiFetch, isOfflineQueuedResult } from "../../lib/api";
import { formatDateTime } from "../../lib/order-display";
import { useApiResource } from "../../lib/use-api-resource";
import { Button } from "../admin-ui/button";
import { Card, CardBody, CardHeader } from "../admin-ui/card";
import { Modal } from "../admin-ui/modal";

type Decision = "REQUEST_RECOUNT" | "REVIEWED";
type Variance = {
  id: string;
  fromShiftNumber: number;
  toShiftNumber: number | null;
  declaredAmount: string;
  countedAmount: string;
  varianceAmount: string;
  createdAt: string;
  status: "PENDING" | "ACCEPTED" | "REJECTED" | "DISPUTED";
  canReview: boolean;
  history: { decision: Decision; reason: string; createdAt: string }[];
};
const exactFormatter = new Intl.NumberFormat("uz-UZ", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
function exactMoney(amount: string | number) {
  const value = Number(amount);
  return Number.isFinite(value) ? exactFormatter.format(value) + " so'm" : "—";
}

const decisionLabels: Record<Decision, string> = {
  REQUEST_RECOUNT: "Qayta sanash so'raldi",
  REVIEWED: "Tekshirildi",
};
const statusLabels: Record<Variance["status"], string> = {
  PENDING: "Topshiruv kutilmoqda",
  ACCEPTED: "Topshiruv qabul qilingan",
  REJECTED: "Topshiruv rad etilgan",
  DISPUTED: "Topshiruv bahsli",
};

export function HandoverVariancePanel({ branchId }: { branchId: string }) {
  const resource = useApiResource(
    () => branchId
      ? apiFetch<Variance[]>("/shifts/handover-variances?" + new URLSearchParams({ branchId }))
      : Promise.resolve([]),
    [branchId],
    "Tafovutlarni yuklab bo'lmadi.",
  );
  const [selected, setSelected] = useState<{ id: string; decision: Decision } | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState("");
  const savingRef = useRef(false);

  function open(id: string, decision: Decision) {
    setReason("");
    setError("");
    setResult("");
    setSelected({ id, decision });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selected || !reason.trim() || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      const response = await apiFetch<{ id: string; decision: Decision }>(
        "/shifts/handover-variances/" + encodeURIComponent(selected.id) + "/review",
        { method: "POST", body: JSON.stringify({ branchId, decision: selected.decision, reason: reason.trim() }) },
      );
      if (isOfflineQueuedResult(response) || !response?.id) throw new Error("Qaror tasdiqlanmadi. Ulanishni tekshirib, ro'yxatni yangilang.");
      setResult(decisionLabels[selected.decision] + ". Kassa balansi o'zgarmadi.");
      setSelected(null);
      await resource.reloadAndWait();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Qaror saqlanmadi.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader title="Naqd topshiruv tafovutlari" description="Oxirgi 30 ta sanoq dalili. Qaror pul o'tkazmaydi va topshiruvni yopmaydi." />
      <CardBody>
        {!branchId ? <p>Tafovutlarni ko'rish uchun filialni tanlang.</p> : resource.isLoading ? <p role="status">Yuklanmoqda…</p>
          : resource.error ? <div><p role="alert">{resource.error}</p><Button onClick={resource.reload}>Qayta yuklash</Button></div>
          : !resource.data?.length ? <p>Tafovutlar qayd etilmagan.</p> : (
            <ul className="grid gap-3">
              {resource.data.map((entry) => (
                <li className="grid min-w-0 gap-2 rounded-lg border p-3" key={entry.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>Smena #{entry.fromShiftNumber}{entry.toShiftNumber ? " → #" + entry.toShiftNumber : ""}</strong>
                    <span>{statusLabels[entry.status]}</span>
                  </div>
                  <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
                    <div><dt>Topshirilishi kerak</dt><dd>{exactMoney(entry.declaredAmount)}</dd></div>
                    <div><dt>Sanalgan</dt><dd>{exactMoney(entry.countedAmount)}</dd></div>
                    <div><dt>{Number(entry.varianceAmount) < 0 ? "Kamomad" : "Ortiqcha"}</dt>
                      <dd>{exactMoney(Math.abs(Number(entry.varianceAmount)))}</dd></div>
                  </dl>
                  <small>{formatDateTime(entry.createdAt)}</small>
                  {entry.history.length > 0 && (
                    <ol className="grid gap-1 text-sm">
                      {entry.history.map((event) => (
                        <li className="break-words" key={event.decision}>
                          <strong>{decisionLabels[event.decision]}:</strong> {event.reason} · {formatDateTime(event.createdAt)}
                        </li>
                      ))}
                    </ol>
                  )}
                  {entry.canReview && (
                    <div className="flex flex-wrap gap-2">
                      {!entry.history.some((event) => event.decision === "REQUEST_RECOUNT") &&
                        <Button onClick={() => open(entry.id, "REQUEST_RECOUNT")}>Qayta sanashni so'rash</Button>}
                      <Button onClick={() => open(entry.id, "REVIEWED")}>Tekshirildi deb belgilash</Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        {result && <p role="status" className="mt-2">{result}</p>}
      </CardBody>
      <Modal isOpen={Boolean(selected)} dismissOnBackdrop={false} title={selected?.decision === "REQUEST_RECOUNT" ? "Qayta sanashni so'rash" : "Tekshiruvni qayd etish"}
        onClose={() => { if (!saving) setSelected(null); }}>
        <form onSubmit={submit} className="grid gap-3">
          <p>Qaror tarixda saqlanadi. Kassa balansi o'zgarmaydi.</p>
          <label className="grid gap-1">
            <span>Sabab yoki tekshiruv natijasi</span>
            <textarea required maxLength={500} rows={3} className="rounded border bg-transparent p-2"
              value={reason} disabled={saving} onChange={(event) => setReason(event.target.value)} />
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={saving || !reason.trim()}>Qarorni saqlash</Button>
            <Button type="button" disabled={saving} onClick={() => setSelected(null)}>Bekor qilish</Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}
