"use client";

import type { UiLinkComponent } from "./link";
import { Icon, type IconName } from "./icon";

/*
 * KPI kartochkalari — AdminLTE `_small-box.scss` / `_info-box.scss` anatomiyasidan.
 *
 * AdminLTE responsive qoidasi saqlangan: katta raqam `lg` da kichrayadi,
 * `xl` da yana kattalashadi — 4 ustunli qatorda raqam sig'ishi uchun.
 *
 * `icon` MAJBURIY. Ilgari u ixtiyoriy edi va berilmaganda yorliqning birinchi
 * harfi 64px kvadratda ko'rsatilardi — 32 ta chaqiruvning hech biri ikonka
 * bermagan, ya'ni butun panel bo'ylab harf kvadratlari turardi.
 */

export type StatTone = "brand" | "neutral" | "success" | "danger" | "warning";

const statTones: Record<StatTone, string> = {
  brand: "bg-mz-shell text-mz-shell-fg",
  neutral: "bg-mz-surface text-mz-text border border-mz-border",
  success: "bg-mz-success-bg text-mz-success",
  danger: "bg-mz-danger-bg text-mz-danger",
  warning: "bg-mz-warning-bg text-mz-warning",
};

/** Ikonka chipi — `brand` ohangda oltin, qolganida ohang rangida. */
const iconTones: Record<StatTone, string> = {
  brand: "bg-mz-shell-deep text-mz-primary",
  neutral: "bg-mz-surface-sunken text-mz-accent",
  success: "bg-mz-success-bg text-mz-success",
  danger: "bg-mz-danger-bg text-mz-danger",
  warning: "bg-mz-warning-bg text-mz-warning",
};

/**
 * Katta KPI bloki (AdminLTE `small-box`).
 */
export type StatBoxProps = {
  label: string;
  value: string;
  hint?: string;
  icon?: IconName;
  tone?: StatTone;
  href?: string;
  LinkComponent?: UiLinkComponent;
  className?: string;
};

export function StatBox({
  label,
  value,
  hint,
  icon,
  tone = "neutral",
  href,
  LinkComponent,
  className: customClassName = "",
}: StatBoxProps) {
  const className = `rounded-mz-card p-4 shadow-mz-card ${statTones[tone]} ${
    href
      ? "block transition hover:-translate-y-0.5 hover:shadow-mz-overlay focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mz-accent"
      : ""
  } ${customClassName}`;
  const content = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="break-words text-[13px] font-semibold">
          {label}
        </p>
        {icon ? (
          <span
            aria-hidden="true"
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-mz-control ${iconTones[tone]}`}
          >
            <Icon className="h-[18px] w-[18px]" name={icon} />
          </span>
        ) : null}
      </div>
      <p className="mt-2 break-words text-3xl font-bold leading-none tabular-nums lg:text-2xl xl:text-3xl">
        {value}
      </p>
      {hint ? <p className="mt-2 text-[13px]">{hint}</p> : null}
    </>
  );

  if (href) {
    const linkProps = {
      "aria-label": label + ": " + value,
      className,
      href,
      children: content,
    };

    return LinkComponent ? (
      <LinkComponent {...linkProps} />
    ) : (
      <a {...linkProps} />
    );
  }

  return <div className={className}>{content}</div>;
}

/**
 * Ixcham KPI qatori (AdminLTE `info-box`) — min-height 80px, chapda ikonka bloki.
 */
export function InfoBox({
  label,
  value,
  icon,
  tone = "neutral",
  description,
  className = "",
}: {
  label: string;
  value: string;
  icon: IconName;
  tone?: StatTone;
  description?: string;
  className?: string;
}) {
  return (
    <div className={`flex min-h-20 items-center gap-3 rounded-mz-card border border-mz-border bg-mz-surface p-2 shadow-mz-card ${className}`}>
      <span
        aria-hidden="true"
        className={`grid h-16 w-16 shrink-0 place-items-center rounded-mz-card ${statTones[tone]}`}
      >
        <Icon className="h-6 w-6" name={icon} />
      </span>
      <div className="min-w-0 flex-1 px-1">
        <p className="break-words text-[13px] font-semibold text-mz-text-muted">
          {label}
        </p>
        <p className="mt-0.5 break-words text-xl font-bold tabular-nums text-mz-text">
          {value}
        </p>
        {description ? (
          <p className="break-words text-[13px] text-mz-text-muted">
            {description}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * KPI qatori uchun grid. `sm` da 2 ustun, `lg` da 4 —
 * DESIGN_RULES: kichik ekranda gorizontal overflow bo'lmasligi kerak.
 */
export function StatGrid({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 ${className}`}>
      {children}
    </div>
  );
}
