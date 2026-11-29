"use client";
import { useTranslations } from "next-intl";
import { Phone } from "lucide-react";

export function nationalPhoneValue(raw: string, previous = ""): string {
  const text = raw.trim();
  if (/^(?:\+|00)/.test(text) && !/^(?:\+|00)998/.test(text)) return previous;
  let digits = text.replace(/\D/g, "");
  if (digits.startsWith("00998")) digits = digits.slice(5);
  else if (digits.length > 9 && digits.startsWith("998"))
    digits = digits.slice(3);
  if (digits.length > 9) return previous;
  return digits;
}

export function PhoneInput({
  value,
  onChange,
  disabled = false,
  id,
  invalid = false,
  describedBy,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  /*
   * `id`, `invalid` va `describedBy` checkout uchun qo'shildi: u
   * birinchi xato maydoniga fokus beradi (`checkout-<maydon>` id'si
   * bo'yicha) va xato matnini `aria-describedby` bilan bog'laydi,
   * shunda ekran o'qish dasturi "yaroqsiz" deb aytganda SABABINI ham
   * o'qiydi.
   */
  id?: string;
  invalid?: boolean;
  describedBy?: string;
}) {
  const t = useTranslations("Customer");
  const nationalValue = nationalPhoneValue(value);
  return (
    <label className="grid min-w-0 gap-2 text-sm font-semibold text-[color:var(--mf-text)]">
      {t("telefon_raqam_bf9c4c5d")}<span
        className="flex min-w-0 items-center overflow-hidden rounded-lg border border-[#b8d3cb] bg-[var(--mf-card)] shadow-sm transition focus-within:border-[#007a68] focus-within:ring-2 focus-within:ring-[#007a68]/20"
        style={{ minHeight: 52, opacity: disabled ? 0.65 : 1 }}
      >
        <span
          aria-hidden="true"
          className="flex shrink-0 items-center gap-2 border-r border-[#d8e5df] bg-[var(--mf-raised)] px-3 py-3 text-[color:var(--mf-ink-accent)]"
        >
          <Phone size={16} />
          <span>+998</span>
        </span>
        <input
          aria-label={t("telefon_raqam_bf9c4c5d")}
          autoComplete="tel-national"
          inputMode="tel"
          type="tel"
          {...(id ? { id } : {})}
          {...(invalid ? { "aria-invalid": true } : {})}
          {...(describedBy ? { "aria-describedby": describedBy } : {})}
          maxLength={18}
          placeholder="90 123 45 67"
          value={nationalValue}
          disabled={disabled}
          className="w-full min-w-0 flex-1 bg-transparent px-3 py-3 text-base font-medium text-[color:var(--mf-text)] outline-none"
          style={{ border: 0, borderRadius: 0, boxShadow: "none" }}
          onChange={(event) =>
            onChange(nationalPhoneValue(event.target.value, nationalValue))
          }
          onPaste={(event) => {
            event.preventDefault();
            onChange(
              nationalPhoneValue(event.clipboardData.getData("text"), nationalValue),
            );
          }}
        />
      </span>
    </label>
  );
}
