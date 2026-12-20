"use client";

import { requestSignal } from "../../lib/request-signal.mjs";


import { useCallback, useEffect, useRef, useState } from "react";
import { Printer } from "lucide-react";
import { apiFetch } from "../../lib/api";
import {
  getApiFreshnessScope,
  isApiResponseCached,
} from "../../lib/offline-freshness.mjs";
import { readSession } from "../../lib/session";
import {
  createShiftReportPrintPayload,
  printShiftReport,
  shiftReportHtml,
} from "../../lib/shift-close-report.mjs";
import styles from "./staff.module.css";
import type { ShiftPaymentTotals } from "./shift-payment-summary";

type ProductSale = { productName: string; quantity: string };
type ProductResult = { rows: ProductSale[]; cached: boolean };
const quantities = new Intl.NumberFormat("uz-UZ", { maximumFractionDigits: 3 });

type ReportShift = ShiftPaymentTotals & {
  id: string;
  shiftNumber: number;
  orderCount?: number;
  employeeId?: string | null;
  openedAt: string;
  closedAt?: string | null;
  expectedCash?: string | null;
  closingBalance?: string | null;
  cashDifference?: string | null;
  branch?: { id?: string; name?: string | null } | null;
  employee?: {
    id?: string;
    firstName?: string | null;
    lastName?: string | null;
  } | null;
};

export function ShiftClosePrintReport({
  shift,
  autoPrint = false,
  compact = false,
}: {
  shift: ReportShift;
  autoPrint?: boolean;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const printing = useRef(false);
  const autoPrinted = useRef<string | null>(null);
  const productRequest = useRef<{ id: string; promise: Promise<ProductResult> } | null>(null);
  const [productResult, setProductResult] = useState<
    { id: string; result: ProductResult | null } | undefined
  >();
  const readProducts = useCallback(() => {
    if (productRequest.current?.id === shift.id) return productRequest.current.promise;
    const path = `/cash-register/shift/${encodeURIComponent(shift.id)}/product-sales`;
    const scope = getApiFreshnessScope(readSession()?.user ?? null);
    const promise = apiFetch<ProductSale[]>(path, {
      cache: "no-store",
      signal: requestSignal(7000),
    }).then((rows) => {
      if (!Array.isArray(rows)) throw new Error("Mahsulotlar hisoboti yuklanmadi.");
      return {
        rows,
        cached: isApiResponseCached(path, window.location.pathname, scope),
      };
    }).finally(() => {
      if (productRequest.current?.promise === promise) productRequest.current = null;
    });
    productRequest.current = { id: shift.id, promise };
    return promise;
  }, [shift.id]);

  useEffect(() => {
    let ignore = false;
    readProducts().then(
      (result) => { if (!ignore) setProductResult({ id: shift.id, result }); },
      () => { if (!ignore) setProductResult({ id: shift.id, result: null }); },
    );
    return () => { ignore = true; };
  }, [readProducts, shift.id]);

  const print = useCallback(async () => {
    if (printing.current) return;
    printing.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await readProducts().catch(() => null);
      const reportShift = {
        ...shift,
        pendingSync: shift.pendingSync || Boolean(result?.cached),
      };
      const desktopApi = window.mazettoDesktop?.api;
      if (desktopApi && reportShift.branch?.id) {
        const session = readSession();
        if (session) {
          const requestId =
            typeof crypto.randomUUID === "function"
              ? crypto.randomUUID()
              : Date.now() + "-" + Math.random().toString(36).slice(2);
          const payload = createShiftReportPrintPayload(
            reportShift,
            [],
            requestId,
            compact,
            result?.rows,
          );
          const response = await desktopApi.request({
            path: "/desktop/prints/shift-report",
            method: "POST",
            body: JSON.stringify(payload),
            headers: {
              Authorization:
                session.tokens.tokenType + " " + session.tokens.accessToken,
            },
          });
          const envelope = JSON.parse(response.body) as {
            success?: boolean;
            data?: { queued?: boolean };
            error?: { message?: string | string[] };
          };
          const responseMessage = Array.isArray(envelope.error?.message)
            ? envelope.error.message.join(", ")
            : envelope.error?.message;
          if (response.status >= 400 || envelope.success !== true) {
            throw new Error(responseMessage || "Hisobot printerga yuborilmadi.");
          }
          if (envelope.data?.queued) {
            setNotice("Hisobot sozlangan printerlar navbatiga yuborildi.");
            return;
          }
        }
      }
      await printShiftReport(shiftReportHtml(reportShift, [], compact, result?.rows));
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Hisobotni chop etib bo'lmadi.",
      );
    } finally {
      printing.current = false;
      setBusy(false);
    }
  }, [shift, readProducts, compact]);
  useEffect(() => {
    if (!autoPrint || autoPrinted.current === shift.id) return;
    autoPrinted.current = shift.id;
    void print();
  }, [autoPrint, print, shift.id]);
  const display = productResult?.id === shift.id ? productResult.result : undefined;
  return (
    <div>
      <section className={styles.shiftSummary} aria-label="Sotilgan mahsulotlar">
        <h2>Sotilgan mahsulotlar</h2>
        {display === undefined && <p className={styles.muted} role="status">Yuklanmoqda…</p>}
        {display === null && <p className={styles.muted}>Mahsulotlar hisoboti mavjud emas.</p>}
        {display?.cached && <p className={styles.muted}>Oxirgi saqlangan nusxa.</p>}
        {display?.rows.length === 0 && <p className={styles.muted}>Sotilgan mahsulot yo‘q.</p>}
        {display && display.rows.length > 0 && (
          <table className={styles.shiftProducts}>
            <thead><tr><th>Mahsulot</th><th>Soni</th></tr></thead>
            <tbody>
              {display.rows.map(({ productName, quantity }) => (
                <tr key={productName}><td>{productName}</td><td>{quantities.format(Number(quantity))}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <button
        className={styles.secondary}
        type="button"
        disabled={busy}
        onClick={() => void print()}
      >
        <Printer size={18} />
        {busy ? "Hisobot tayyorlanmoqda..." : compact ? "Buyurtmalar hisobotini chop etish" : "Smena hisobotini chop etish"}
      </button>
      {notice && (
        <p className={styles.success} role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}{!compact && " Smena yopilgan, qayta yopish shart emas."}
        </p>
      )}
    </div>
  );
}
