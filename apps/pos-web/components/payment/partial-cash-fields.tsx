"use client";

import { sanitizeCashInput } from "../../lib/cash-entry.mjs";
import { formatMoney } from "../../lib/order-display";
import styles from "../staff/staff.module.css";

export function PartialCashFields({ value, card, onChange, disabled }: {
  value: string;
  card: number | null;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <>
      <label className={styles.field}>
        <span>Naqd qismi</span>
        <input
          className={styles.input}
          disabled={disabled}
          inputMode="numeric"
          maxLength={12}
          onChange={(event) => onChange(sanitizeCashInput(event.target.value))}
          placeholder="0"
          type="text"
          value={value}
        />
      </label>
      <div className={styles.paySummaryRow} role="status">
        <span>Karta qismi</span>
        <b>{card === null ? "—" : formatMoney(card)}</b>
      </div>
      {value && card === null ? (
        <p className={styles.note}>Naqd qismi 0 dan katta va jami summadan kichik bo‘lishi kerak.</p>
      ) : null}
    </>
  );
}
