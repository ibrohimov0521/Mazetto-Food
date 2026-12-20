"use client";

import { requestSignal } from "../../lib/request-signal.mjs";


import { StaffSelect } from "./staff-select";
import { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, Check, Clock3, Info } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { getIdempotencyIntent } from "../../lib/idempotency-intent.mjs";
import { StaffDialog } from "./staff-shell";
import styles from "./staff.module.css";
import handover from "./cash-handover.module.css";
import { CashTransferDetailButton } from "./cash-transfer-detail";

export type OutgoingTransfer = {
  id: string;
  amount: string;
  status: string;
  createdAt: string;
  pendingSync?: boolean;
  commandId?: string;
  toShift?: {
    employee?: { firstName: string; lastName?: string | null };
  } | null;
};
export type CashReceiver = {
  shiftId: string;
  employeeId: string;
  firstName: string;
  lastName?: string | null;
  employeeCode?: string;
};
const labels: Record<string, string> = {
  PENDING: "Kassir tasdig'i kutilmoqda",
  PENDING_SYNC: "Internet qaytishini kutmoqda",
  ACCEPTED: "Qabul qilindi",
  REJECTED: "Qaytarildi",
  DISPUTED: "Tekshiruvda",
};
const money = (value: number | string) =>
  Number(value).toLocaleString("uz-UZ") + " so'm";

export function CashHandover({
  shiftId,
  balance,
  receivers,
  transfers,
  onChanged,
}: {
  shiftId: string;
  balance: number;
  receivers: CashReceiver[];
  transfers: OutgoingTransfer[];
  onChanged: () => Promise<void>;
}) {
  const [amount, setAmount] = useState("");
  const [receiverShiftId, setReceiverShiftId] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const idempotency = useRef<{ fingerprint: string; key: string } | null>(null);
  const statusId = useId();
  const receiverLabelId = useId();
  const hasReceiver = receivers.length > 0;
  const value = Number(amount);
  const receiver = receivers.find(
    (candidate) => candidate.shiftId === receiverShiftId,
  );
  const valid =
    amount !== "" &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= balance &&
    receiver !== undefined;

  useEffect(() => {
    if (!receivers.some((candidate) => candidate.shiftId === receiverShiftId)) {
      setReceiverShiftId(
        receivers.length === 1 ? (receivers[0]?.shiftId ?? "") : "",
      );
    }
  }, [receiverShiftId, receivers]);

  async function submit() {
    if (lock.current || !valid) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const fingerprint = `${shiftId}:${receiverShiftId}:${value}`;
      idempotency.current = getIdempotencyIntent(
        idempotency.current,
        fingerprint,
        "cash-transfer",
      );
      const idempotencyKey = idempotency.current.key;
      await apiFetch("/cash-register/transfers", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({ amount: value, toShiftId: receiverShiftId }),
        signal: requestSignal(15000),
      });
      idempotency.current = null;
      setConfirming(false);
      setAmount("");
      try {
        await onChanged();
      } catch {
        setError("Pul topshirildi, lekin ro'yxat yangilanmadi. Sahifani yangilang.");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Pul topshirilmadi");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <section
      className={`${styles.shiftSummary} ${handover.section}`}
      aria-label="Pul topshirish"
      key={shiftId}
    >
      <div className={handover.heading}>
        <div>
          <h2 className={styles.pageHeading}>Kassirga pul topshirish</h2>
          <p className={styles.muted}>
            Kassada mavjud: <strong>{money(balance)}</strong>
          </p>
        </div>
        <ArrowUpRight aria-hidden="true" size={20} />
      </div>
      <div className={handover.form}>
        <label className={`${styles.field} ${handover.field}`}>
          <span id={receiverLabelId}>Qabul qiluvchi kassir</span>
          <StaffSelect
            aria-labelledby={receiverLabelId}
            className={`${styles.input} ${handover.control}`}
            value={receiverShiftId}
            disabled={busy || !hasReceiver}
            aria-describedby={!hasReceiver ? statusId : undefined}
            onChange={(event) => setReceiverShiftId(event.target.value)}
          >
            <option value="">
              {hasReceiver ? "Kassirni tanlang" : "Kassir mavjud emas"}
            </option>
            {receivers.map((candidate) => (
              <option key={candidate.shiftId} value={candidate.shiftId}>
                {candidate.firstName} {candidate.lastName ?? ""}
                {candidate.employeeCode ? ` · ${candidate.employeeCode}` : ""}
              </option>
            ))}
          </StaffSelect>
        </label>
        <label className={`${styles.field} ${handover.field}`}>
          Topshirish summasi
          <input
            className={`${styles.input} ${handover.control}`}
            type="number"
            inputMode="numeric"
            min="1"
            max={balance}
            step="1"
            placeholder="0"
            value={amount}
            disabled={busy || !hasReceiver}
            aria-describedby={!hasReceiver ? statusId : undefined}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <div className={handover.actions}>
          <button
            className={`${styles.secondary} ${handover.control}`}
            data-mz-keep-size=""
            type="button"
            disabled={busy || !hasReceiver || balance <= 0}
            onClick={() => setAmount(String(balance))}
          >
            Barcha naqd
          </button>
          <button
            className={`${styles.primary} ${handover.control}`}
            data-mz-keep-size=""
            type="button"
            disabled={!valid || busy}
            onClick={() => setConfirming(true)}
          >
            <ArrowUpRight aria-hidden="true" size={18} />
            Topshirish
          </button>
        </div>
      </div>
      {error && !confirming && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <p className={handover.status} id={statusId} role="status">
        {!hasReceiver ? (
          <>
            <Info aria-hidden="true" size={15} />
            <span>Shu filialda ochiq kassir smenasi yo'q.</span>
          </>
        ) : null}
      </p>
      {transfers.length > 0 && (
        <div className={styles.historyList} style={{ marginTop: 18 }}>
          {transfers.map((transfer) => (
            <article className={styles.historyOrder} key={transfer.id}>
              <div>
                <strong>{money(transfer.amount)}</strong>
                <span className={styles.muted}>
                  {new Date(transfer.createdAt).toLocaleString("uz-UZ", {
                    timeZone: "Asia/Tashkent",
                  })}
                  {transfer.toShift?.employee &&
                    ` - ${transfer.toShift.employee.firstName} ${transfer.toShift.employee.lastName ?? ""}`}
                </span>
              </div>
              <span
                className={styles.badge}
                data-tone={transfer.status === "ACCEPTED" ? "ready" : "waiting"}
              >
                {transfer.status === "ACCEPTED" ? (
                  <Check size={14} />
                ) : (
                  <Clock3 size={14} />
                )}
                {labels[transfer.status] ?? transfer.status}
              </span>
              {transfer.pendingSync ? (
                <span className={styles.muted}>Qurilmada saqlandi</span>
              ) : (
                <CashTransferDetailButton transferId={transfer.id} />
              )}
            </article>
          ))}
        </div>
      )}
      {confirming && (
        <StaffDialog
          busy={busy}
          title="Pulni tanlangan kassirga topshirasizmi?"
          onClose={() => {
            if (!busy) setConfirming(false);
          }}
        >
          <p className={styles.pageHeading}>{money(value)}</p>
          <p className={styles.muted}>
            {receiver
              ? `${receiver.firstName} ${receiver.lastName ?? ""} kassir smenasiga yuboriladi.`
              : "Avval pulni qabul qiladigan kassirni tanlang."}{" "}
            Summa kassangizdan chiqariladi va qabul qilinmaguncha topshirish
            holatida turadi.
          </p>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          <button
            className={styles.primary}
            type="button"
            disabled={busy || !valid}
            onClick={() => void submit()}
          >
            <Check size={18} />
            {busy ? "Yuborilmoqda..." : "Tasdiqlash"}
          </button>
        </StaffDialog>
      )}
    </section>
  );
}
