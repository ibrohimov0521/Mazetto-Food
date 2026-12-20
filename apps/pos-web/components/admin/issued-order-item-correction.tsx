"use client";

import { requestSignal } from "../../lib/request-signal.mjs";


import { useRef, useState } from "react";
import { apiFetch } from "../../lib/api";
import { hasPermission, type AuthUser } from "../../lib/auth";
import { hasIssuedReceiptOrPayment, isReceiptCorrectionAdmin } from "../../lib/issued-receipt-policy";
import { Button } from "../admin-ui/button";
import { FormField, Select, Textarea } from "../admin-ui/form";
import { Modal } from "../admin-ui/modal";
import type { AdminOrder } from "./admin-orders";

type Item = NonNullable<AdminOrder["items"]>[number];
type OpenShift = { id: string; shiftNumber: number };

export function IssuedOrderItemCorrection({ order, user, onChanged }: {
  order: AdminOrder;
  user: AuthUser | null;
  onChanged: () => void;
}) {
  const [target, setTarget] = useState<{ item: Item; version: number } | null>(null);
  const [openShifts, setOpenShifts] = useState<OpenShift[]>([]);
  const [shiftId, setShiftId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const intent = useRef<{ fingerprint: string; key: string } | null>(null);
  const lookup = useRef(0);
  const branchId = order.branch?.id;
  const eligible =
    isReceiptCorrectionAdmin(user) &&
    hasPermission(user, "ORDER_UPDATE") &&
    Boolean(user?.employeeId && branchId && user.branchId === branchId) &&
    order.status !== "CANCELLED" &&
    hasIssuedReceiptOrPayment(order);
  if (!eligible) return null;

  const items = (order.items ?? []).filter((item) => item.status !== "CANCELLED");
  const canRefund = hasPermission(user, "PAYMENT_REFUND");

  async function open(item: Item) {
    if (!branchId) return;
    const request = ++lookup.current;
    setTarget({ item, version: order.version });
    setOpenShifts([]);
    setShiftId("");
    setReason("");
    setError("");
    setLoading(true);
    intent.current = null;
    try {
      const shifts = await apiFetch<OpenShift[]>(
        `/shifts?status=OPEN&branchId=${encodeURIComponent(branchId)}&limit=100`,
      );
      if (request !== lookup.current) return;
      const compatible = shifts.filter((shift) => !order.shiftId || order.shiftId === shift.id);
      setOpenShifts(compatible);
      setShiftId(compatible.length === 1 ? compatible[0]?.id ?? "" : "");
      if (!compatible.length) setError("Bu buyurtma uchun mos ochiq kassa smenasi topilmadi.");
    } catch (caught) {
      if (request === lookup.current) {
        setError(caught instanceof Error ? caught.message : "Ochiq smenalarni yuklab bo'lmadi.");
      }
    } finally {
      if (request === lookup.current) setLoading(false);
    }
  }

  function close() {
    if (saving) return;
    lookup.current += 1;
    setTarget(null);
  }

  async function submit() {
    if (!eligible || !target || !shiftId || reason.trim().length < 3 || saving || order.version !== target.version) return;
    const payload = {
      shiftId,
      expectedVersion: target.version,
      reasonCode: "ADMIN_RECEIPT_ITEM_CANCELLED",
      reason: reason.trim(),
    };
    const fingerprint = JSON.stringify([order.id, target.item.id, payload]);
    if (intent.current?.fingerprint !== fingerprint) {
      intent.current = { fingerprint, key: crypto.randomUUID() };
    }
    setSaving(true);
    setError("");
    try {
      await apiFetch(
        `/orders/${encodeURIComponent(order.id)}/items/${encodeURIComponent(target.item.id)}/actions/cancel`,
        {
          method: "POST",
          body: JSON.stringify(payload),
          headers: { "Idempotency-Key": intent.current.key },
          signal: requestSignal(15000),
        },
      );
      lookup.current += 1;
      setTarget(null);
      onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Mahsulotni bekor qilib bo'lmadi.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {items.length > 0 && (
        <details className="border-t border-mz-border px-3 py-2">
          <summary className="cursor-pointer text-sm font-semibold">Chekdagi mahsulotni bekor qilish</summary>
          <div className="mt-2 grid gap-1">
            {items.map((item) => (
              <div className="flex flex-wrap items-center justify-between gap-2" key={item.id}>
                <span className="text-sm">{item.productName}{item.variantName ? ` · ${item.variantName}` : ""}</span>
                <Button aria-label={`${item.productName} — bekor qilish`} size="sm" variant="ghost" onClick={() => void open(item)}>
                  Bekor qilish
                </Button>
              </div>
            ))}
          </div>
        </details>
      )}
      {target && (
        <Modal
          description={canRefund
            ? "Asl chek tarixda qoladi. Kerak bo‘lsa, naqd qaytarish va alohida chek yoziladi."
            : "Asl chek tarixda qoladi. Pul qaytarish talab qilinsa, amal bajarilmaydi."}
          dismissOnBackdrop={false}
          footer={<>
            <Button disabled={saving} onClick={close} variant="ghost">Ortga</Button>
            <Button disabled={loading || !shiftId || reason.trim().length < 3 || order.version !== target.version}
              isLoading={saving} data-form-error-trigger onClick={() => void submit()} variant="danger">Tasdiqlash</Button>
          </>}
          isOpen
          onClose={close}
          title={`${target.item.productName} — bekor qilish`}
        >
          <FormField label="Ochiq kassa smenasi">
            {(props) => (
              <Select {...props} disabled={loading || saving || !openShifts.length} value={shiftId}
                onChange={(event) => setShiftId(event.target.value)}>
                <option value="">{loading ? "Smenalar yuklanmoqda…" : "Smenani tanlang"}</option>
                {openShifts.map((shift) => <option key={shift.id} value={shift.id}>Smena #{shift.shiftNumber}</option>)}
              </Select>
            )}
          </FormField>
          <FormField label="Bekor qilish sababi">
            {(props) => (
              <Textarea {...props} disabled={saving} maxLength={500} value={reason}
                onChange={(event) => setReason(event.target.value)} />
            )}
          </FormField>
          {order.version !== target.version && (
            <p role="alert">Buyurtma o‘zgardi. Yopib, amalni qayta oching.</p>
          )}
          {error && <p className="text-sm text-mz-danger" role="alert">{error}</p>}
        </Modal>
      )}
    </>
  );
}
