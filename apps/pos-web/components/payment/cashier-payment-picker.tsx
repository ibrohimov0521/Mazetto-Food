"use client";

import { useId, useRef } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import {
  cashierOtherPaymentCodes,
  isCashierOtherPayment,
  paymentMethodLabel,
} from "./payment-methods";
import styles from "./cashier-payment-picker.module.css";

const primaryCodes = ["CASH", "CARD"] as const;

export function CashierPaymentPicker<T extends string>({
  methods,
  value,
  disabled = false,
  partialValue,
  partialAllowed,
  onChange,
}: {
  methods: readonly T[];
  value: T;
  disabled?: boolean;
  partialValue: T;
  partialAllowed: boolean;
  onChange: (value: T) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const initial = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const isOther = isCashierOtherPayment(value);
  const isPartial = value === partialValue;

  function choose(code: string) {
    const available = methods.find((method) => method === code);
    if (available === undefined || disabled) return;
    onChange(available);
    dialog.current?.close();
  }

  return (
    <div className={styles.picker}>
      <div className={styles.methods} role="group" aria-label="To‘lov turi">
        {primaryCodes.map((code) => (
          <button
            aria-pressed={value === code}
            className={styles.method}
            disabled={disabled || !methods.some((method) => method === code)}
            key={code}
            onClick={() => choose(code)}
            type="button"
          >
            {value === code ? <Check aria-hidden="true" size={14} /> : null}
            <span>{paymentMethodLabel(code)}</span>
          </button>
        ))}
        <button
          aria-haspopup="dialog"
          aria-label="Boshqalar"
          aria-pressed={isOther}
          className={styles.method}
          disabled={disabled}
          onClick={() => {
            dialog.current?.showModal();
            initial.current?.focus();
          }}
          ref={trigger}
          type="button"
        >
          {isOther ? <Check aria-hidden="true" size={14} /> : null}
          <span>{isOther ? paymentMethodLabel(value) : "Boshqalar"}</span>
          <ChevronDown aria-hidden="true" size={13} />
        </button>
      </div>
      {partialAllowed || isPartial ? (
        <button
          aria-pressed={isPartial}
          className={styles.partial}
          disabled={disabled || !partialAllowed}
          onClick={() => onChange(partialValue)}
          type="button"
        >
          {isPartial ? <Check aria-hidden="true" size={14} /> : null}
          Qisman naqd
        </button>
      ) : null}
      <dialog
        aria-labelledby={title}
        className={styles.dialog}
        onClose={() => trigger.current?.focus({preventScroll:true})}
        onCancel={(event) => event.stopPropagation()}
        ref={dialog}
      >
        <div className={styles.header}>
          <strong id={title}>Boshqa to‘lov turlari</strong>
          <button
            aria-label="Yopish"
            className={styles.close}
            onClick={() => dialog.current?.close()}
            ref={initial}
            type="button"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className={styles.options}>
          {cashierOtherPaymentCodes.map((code) => (
            <button
              aria-pressed={value === code}
              className={styles.method}
              disabled={disabled || !methods.some((method) => method === code)}
              key={code}
              onClick={() => choose(code)}
              type="button"
            >
              {value === code ? <Check aria-hidden="true" size={14} /> : null}
            <span>{paymentMethodLabel(code)}</span>
            </button>
          ))}
        </div>
        <p className={styles.note}>
          Click yoki Pay me tushumini xizmatda tekshirgandan keyin kassaga kiriting.
          Tizim pul yechmaydi va tushumni o‘zi tasdiqlamaydi.
        </p>
        <p className={styles.note}>
          Tanishlarga: to‘langan buyurtma sifatida qayd etiladi, nasiya emas.
        </p>
      </dialog>
    </div>
  );
}
