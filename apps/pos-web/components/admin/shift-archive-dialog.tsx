"use client";

import { useState } from "react";
import { apiFetch } from "../../lib/api";
import { useApiResource } from "../../lib/use-api-resource";
import { Button } from "../admin-ui/button";
import { Modal } from "../admin-ui/modal";

type ArchivePreview = {
  archived: boolean;
  affectedOrderCount: number;
  blockedOrderCount: number;
};

export function ShiftArchiveDialog({
  shiftId,
  shiftNumber,
  archived,
  onClose,
  onComplete,
}: {
  shiftId: string;
  shiftNumber: number;
  archived: boolean;
  onClose: () => void;
  onComplete: (archived: boolean, orderCount: number) => void;
}) {
  const endpoint = `/shifts/${encodeURIComponent(shiftId)}/archive`;
  const preview = useApiResource(
    () => apiFetch<ArchivePreview>(endpoint),
    [endpoint],
    "Smena ma’lumotlarini yuklab bo‘lmadi.",
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const data = preview.data;
  const stale = data !== null && data.archived !== archived;
  const canSubmit = !preview.isLoading && !preview.error && !stale && data?.blockedOrderCount === 0;

  async function submit() {
    if (!data || !canSubmit || saving) return;
    setSaving(true);
    setSaveError("");
    try {
      const result = await apiFetch<{ updatedOrderCount: number }>(endpoint, {
        method: "PATCH",
        body: JSON.stringify({ archived: !archived, expectedOrderCount: data.affectedOrderCount }),
      });
      onComplete(!archived, result.updatedOrderCount);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Amalni bajarib bo‘lmadi.");
      preview.reload();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      dismissOnBackdrop={false}
      footer={
        <>
          <Button disabled={saving} onClick={onClose} variant="ghost">Bekor qilish</Button>
          <Button disabled={!canSubmit} isLoading={saving} onClick={submit} variant="primary">
            {archived ? "Arxivdan qaytarish" : "Arxivlashni tasdiqlash"}
          </Button>
        </>
      }
      isOpen
      onClose={() => { if (!saving) onClose(); }}
      title={archived ? `#${shiftNumber} smenani arxivdan qaytarish` : `#${shiftNumber} smenani arxivlash`}
    >
      <div className="grid gap-3 text-sm text-mz-text">
        {preview.isLoading ? <p role="status">Buyurtmalar soni tekshirilmoqda…</p> : null}
        {preview.error ? (
          <div className="grid justify-items-start gap-2">
            <p className="text-mz-danger" role="alert">{preview.error}</p>
            <Button onClick={preview.reload} variant="secondary">Qayta tekshirish</Button>
          </div>
        ) : null}
        {stale ? <p role="alert">Smena holati o‘zgardi. Ro‘yxatni yangilang.</p> : null}
        {data && !stale && !preview.isLoading && !preview.error ? (
          data.blockedOrderCount ? (
            <p className="text-mz-danger" role="alert">
              {data.blockedOrderCount} ta buyurtma hali yakunlanmagan yoki to‘lovi tugamagan. Avval ularni yakunlang.
            </p>
          ) : (
            <>
              <p>
                {archived
                  ? `Smena va u bilan arxivlangan ${data.affectedOrderCount} ta buyurtma joriy ro‘yxatga qaytadi.`
                  : `Smena va unga bog‘langan ${data.affectedOrderCount} ta buyurtma arxivga ko‘chadi.`}
              </p>
              <p className="text-mz-text-muted">
                {archived
                  ? "Avval alohida arxivlangan buyurtmalar arxivda qoladi."
                  : "Cheklar, to‘lovlar va hisobotlar saqlanadi. Smenani Arxiv bo‘limidan qaytarishingiz mumkin."}
              </p>
            </>
          )
        ) : null}
        {saveError ? <p className="text-mz-danger" role="alert">{saveError}</p> : null}
      </div>
    </Modal>
  );
}
