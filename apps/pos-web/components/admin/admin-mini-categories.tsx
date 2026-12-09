"use client";

import { useState, type FormEvent } from "react";
import { CatalogCategoryIcon, type CatalogMiniCategory } from "@mazetto/ui";
import { apiFetch } from "../../lib/api";
import { Button } from "../admin-ui/button";
import { FormField, TextInput } from "../admin-ui/form";
import { Modal } from "../admin-ui/modal";
import { useToast } from "../admin-ui/toast";

export type MiniCategory = CatalogMiniCategory & {
  sortOrder: number;
  _count?: { products: number };
};

export function AdminMiniCategories({
  category,
  canCreate,
  canEdit,
  canDelete,
  onClose,
  onChange,
}: {
  category: { id: string; name: string; miniCategories?: MiniCategory[] };
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  onClose: () => void;
  onChange: () => void;
}) {
  const { showToast } = useToast();
  const [draft, setDraft] = useState<{
    id?: string;
    name: string;
    sortOrder: string;
  } | null>(null);
  const [toDelete, setToDelete] = useState<MiniCategory | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url =
    "/menu/categories/" + encodeURIComponent(category.id) + "/mini-categories";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || busy) return;
    await mutate(draft.id ? url + "/" + encodeURIComponent(draft.id) : url, {
      method: draft.id ? "PATCH" : "POST",
      body: JSON.stringify({
        name: draft.name.trim(),
        sortOrder: Number(draft.sortOrder),
      }),
    });
  }

  async function mutate(path: string, options: RequestInit) {
    setBusy(true);
    setError("");
    try {
      await apiFetch(path, options);
      showToast(
        options.method === "DELETE"
          ? "Mini kategoriya o'chirildi."
          : "Mini kategoriya saqlandi.",
        "success",
      );
      setDraft(null);
      setToDelete(null);
      onChange();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "O'zgarishni saqlab bo'lmadi.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      isOpen
      onClose={() => {
        if (!busy) onClose();
      }}
      title={category.name + " — mini kategoriyalar"}
    >
      <div className="grid gap-3">
        <ul className="grid gap-2">
          <li className="flex items-center gap-2 rounded-md border border-mz-border p-2 font-semibold">
            <CatalogCategoryIcon code="OTHER" /> Barchasi
          </li>
          {category.miniCategories?.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center gap-2 rounded-md border border-mz-border p-2"
            >
              <CatalogCategoryIcon code={item.icon} className="shrink-0" />
              <div className="min-w-28 flex-1 break-words">
                <div className="font-semibold">{item.name}</div>
                <div className="text-xs text-mz-text-muted">
                  {item._count?.products ?? 0} ta mahsulot
                </div>
              </div>
              {canEdit ? (
                <Button
                  disabled={busy}
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setToDelete(null);
                    setError("");
                    setDraft({ ...item, sortOrder: String(item.sortOrder) });
                  }}
                >
                  Tahrirlash
                </Button>
              ) : null}
              {canDelete ? (
                <Button
                  disabled={busy}
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    setDraft(null);
                    setError("");
                    setToDelete(item);
                  }}
                >
                  O&apos;chirish
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
        {toDelete ? (
          <div className="grid gap-2 rounded-md border border-mz-border p-3">
            <p>
              <b>{toDelete.name}</b> o&apos;chirilsinmi? Mahsulotlari
              Ichimliklar bo&apos;limidagi Barchasi ro&apos;yxatida qoladi.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy}
                onClick={() => setToDelete(null)}
                variant="ghost"
              >
                Bekor qilish
              </Button>
              <Button
                isLoading={busy}
                onClick={() =>
                  void mutate(url + "/" + encodeURIComponent(toDelete.id), {
                    method: "DELETE",
                  })
                }
                variant="danger"
              >
                O&apos;chirishni tasdiqlash
              </Button>
            </div>
          </div>
        ) : null}
        {draft ? (
          <form
            className="grid gap-3 rounded-md border border-mz-border p-3"
            onSubmit={(event) => void save(event)}
          >
            <FormField label="Mini kategoriya nomi" required>
              {(props) => (
                <TextInput
                  {...props}
                  maxLength={80}
                  required
                  value={draft.name}
                  onChange={(event) =>
                    setDraft({ ...draft, name: event.target.value })
                  }
                />
              )}
            </FormField>
            <FormField label="Saralash tartibi" required>
              {(props) => (
                <TextInput
                  {...props}
                  type="number"
                  min={0}
                  max={9999}
                  required
                  value={draft.sortOrder}
                  onChange={(event) =>
                    setDraft({ ...draft, sortOrder: event.target.value })
                  }
                />
              )}
            </FormField>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy}
                onClick={() => setDraft(null)}
                variant="ghost"
              >
                Bekor qilish
              </Button>
              <Button
                isLoading={busy}
                disabled={!draft.name.trim()}
                type="submit"
              >
                Saqlash
              </Button>
            </div>
          </form>
        ) : canCreate ? (
          <Button
            disabled={busy}
            onClick={() => {
              setError("");
              setToDelete(null);
              const lastOrder = Math.max(
                0,
                ...(category.miniCategories ?? []).map(
                  (item) => item.sortOrder,
                ),
              );
              setDraft({
                name: "",
                sortOrder: String(Math.min(9999, lastOrder + 10)),
              });
            }}
          >
            Mini kategoriya qo&apos;shish
          </Button>
        ) : null}
        {error ? (
          <p className="text-sm text-mz-danger" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
