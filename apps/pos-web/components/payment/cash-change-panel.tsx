"use client";

import styles from "../staff/staff.module.css";
import { useId } from "react";
import { sanitizeCashInput } from "../../lib/cash-entry.mjs";
import { formatMoney } from "../../lib/order-display";

export type CashState = {
  /** Kassir kiritgan yoki «Aniq summa» bilan tanlangan naqd pul. */
  received: number;
  /** Mijozga qaytariladigan pul. */
  change: number;
  /** Yetishmayotgan summa (0 bo'lsa hammasi joyida). */
  shortfall: number;
  /** Kiritilgan qiymat son va naqd ulushidan kam emas. */
  valid: boolean;
  invalidInput?: boolean;
};

/**
 * Naqd maydonini hisoblab beradi.
 *
 * Naqd ulushi bo'lsa kassir olgan summasini kiritadi yoki aniq summani tanlaydi.
 */
export function resolveCash(raw: string, cashDue: number): CashState {
  const trimmed = raw.trim();

  if (!trimmed) {
    return { received: 0, change: 0, shortfall: 0, valid: cashDue === 0 };
  }

  const received = Number(trimmed);

  if (!/^\d+$/.test(trimmed) || !Number.isSafeInteger(received)) {
    return { received: 0, change: 0, shortfall: 0, valid: false, invalidInput: true };
  }

  return {
    received,
    change: Math.max(0, received - cashDue),
    shortfall: Math.max(0, cashDue - received),
    valid: received >= cashDue,
  };
}

/**
 * Naqd pul qabul qilish va qaytim paneli.
 *
 * Bu yerda kiritilgan summa SERVERGA YUBORILMAYDI. Backend
 * (`PaymentsService.processOrderPayment`) qoldiqdan ortiq summani rad
 * etadi — bu to'g'ri hisob-kitob. Ortiqcha pul faqat qaytimni hisoblash
 * uchun kerak, shuning uchun butunlay mijoz tomonida qoladi.
 */
export function CashChangePanel({
  cashDue,
  value,
  onChange,
  cash,
  disabled = false,
}: {
  cashDue: number;
  value: string;
  onChange: (next: string) => void;
  cash: CashState;
  disabled?: boolean;
}) {
  const feedbackId = useId();
  return (
    <div className={styles.payCash}>
      <label className={styles.field}>
        <span>Mijoz uzatgan naqd pul</span>
        <input
          className={styles.input}
          inputMode="numeric"
          type="text"
          maxLength={12}
          pattern="[0-9]*"
          placeholder="0"
          aria-describedby={feedbackId}
          aria-invalid={cash.invalidInput || cash.shortfall > 0}
          disabled={disabled}
          value={value}
          onChange={(event) => {
            const next = event.target.value;
            const grouped = /^\d{1,3}([ ,\u00a0\u202f]\d{3})+$/.test(next);
            onChange(grouped || /^\d*$/.test(next) ? sanitizeCashInput(next) : next);
          }}
        />
      </label>
      <button
        className={styles.secondary}
        disabled={disabled}
        onClick={() => onChange(String(cashDue))}
        type="button"
      >
        Aniq summa
      </button>
      <div
        className={styles.payChange}
        data-tone={cash.invalidInput || cash.shortfall > 0 ? "short" : "change"}
        id={feedbackId}
        role="status"
      >
        {cash.invalidInput ? (
          <span>Naqd pulni butun musbat summada kiriting.</span>
        ) : value ? (
          <>
            <span>{cash.shortfall > 0 ? "Yetishmayapti" : "Qaytim"}</span>
            <strong>
              {formatMoney(cash.shortfall > 0 ? cash.shortfall : cash.change)}
            </strong>
          </>
        ) : (
          <span>Olingan summani kiriting yoki «Aniq summa»ni bosing.</span>
        )}
      </div>
    </div>
  );
}
