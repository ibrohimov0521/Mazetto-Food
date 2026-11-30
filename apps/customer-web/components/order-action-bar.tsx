"use client";
import { useTranslations } from "next-intl";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "@/i18n/navigation";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { AnimatedMoney } from "./motion-primitives";
import "./order-action-bar.css";

type Props = {
  placement?: "cart" | "checkout";
  total: number;
  label: string;
  href?: string;
  onConfirm?: () => void;
  disabled?: boolean;
  busy?: boolean;
  totalLabel?: string;
  notice?: string | null;
};

export function OrderActionBar({
  placement = "cart",
  total,
  label,
  href,
  onConfirm,
  disabled,
  busy,
  totalLabel,
  notice,
}: Props) {
  const t = useTranslations("Customer");
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    // Keep the viewport bar outside animated page containers.
    setHost(document.body);
    return () => setHost(null);
  }, []);
  if (!host) return null;
  const content = (
    <>
      <span>{label}</span>
      {busy ? (
        <LoaderCircle className="mf-order-spinner" size={19} />
      ) : (
        <ArrowRight size={19} />
      )}
    </>
  );
  return createPortal(
    <div
      className="mf-order-action"
      data-placement={placement}
      role="region"
      aria-label={t("buyurtmani_yakunlash_52e18c4a")}
    >
      {notice ? (
        <p className="mf-order-action-notice" role="status">
          {notice}
        </p>
      ) : null}
      <div className="mf-order-action-row">
        <div className="mf-order-action-total">
          <span>{totalLabel ?? t("jami_52cea6a5")}</span>
          <strong>
            <AnimatedMoney value={total} />
          </strong>
        </div>
        {href ? (
          <Link className="mf-order-action-button" href={href}>
            {content}
          </Link>
        ) : (
          <button
            className="mf-order-action-button"
            type="button"
            disabled={disabled}
            aria-busy={busy}
            onClick={onConfirm}
          >
            {content}
          </button>
        )}
      </div>
    </div>,
    host,
  );
}
