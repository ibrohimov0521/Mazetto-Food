import styles from "./staff.module.css";

export type ShiftPaymentTotals = {
  salesTotal?: string | number | null;
  cashTotal?: string | number | null;
  terminalTotal?: string | number | null;
  clickTotal?: string | number | null;
  paymeTotal?: string | number | null;
  familiarTotal?: string | number | null;
  otherPaymentTotal?: string | number | null;
  pendingSync?: boolean;
};

export const SHIFT_PAYMENT_METHODS = [
  ["CASH", "Naqd"],
  ["CARD", "Karta"],
  ["CLICK", "Click"],
  ["PAYME", "Pay me"],
  ["FAMILIAR", "Tanishlarga"],
  ["OTHER", "Boshqa to'lovlar"],
] as const;

const reportMoney = new Intl.NumberFormat("uz-UZ", { maximumFractionDigits: 2 });
function formatReportAmount(value: string | number | null | undefined) {
  if (value == null || (typeof value === "string" && !value.trim())) return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? reportMoney.format(amount) + " so'm" : null;
}

export function ShiftPaymentSummary({ totals, cached = false }: { totals: ShiftPaymentTotals; cached?: boolean }) {
  const values = [
    ["Naqd", totals.cashTotal],
    ["Karta", totals.terminalTotal],
    ["Click", totals.clickTotal],
    ["Pay me", totals.paymeTotal],
    ["Tanishlarga", totals.familiarTotal],
    ["Boshqa to'lovlar", totals.otherPaymentTotal],
    ["Jami savdo tushumi", totals.salesTotal],
  ] as const;
  const displayValues = values.map(([label, value]) => [label, formatReportAmount(value)] as const);
  return (
    <section className={styles.shiftSummary} aria-label="Smena to'lovlari">
      <h2>Smena to'lovlari</h2>
      <p className={styles.muted}>Savdo summalari qaytarimlardan oldin hisoblanadi.</p>
      {(cached || totals.pendingSync) && <p className={styles.muted} role="status">Oxirgi saqlangan nusxa. Jonli ma’lumot emas.</p>}
      <div className={styles.stats}>
        {displayValues.map(([label, value]) => (
          <div className={styles.stat} key={label} data-shift-amount={value === null ? "unknown" : "known"}>
            <span>{label}</span>
            <strong>{value ?? "—"}</strong>
          </div>
        ))}
      </div>
      {displayValues.some(([, value]) => value === null) && <p>— summa haqida ma’lumot yo‘q.</p>}
    </section>
  );
}
