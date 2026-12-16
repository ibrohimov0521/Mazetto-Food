"use client";

import { useMemo, useRef, useState } from "react";
import { AddonIcon } from "../addon-icon";
import { apiFetch, SessionExpiredError } from "../../lib/api";
import { hasPermission } from "../../lib/auth";
import { formatMoney } from "../../lib/order-display";
import { useApiResource } from "../../lib/use-api-resource";
import { useAuth } from "../auth/auth-provider";
import { Badge } from "../admin-ui/badge";
import { Button } from "../admin-ui/button";
import { Card, CardHeader } from "../admin-ui/card";
import {
  DataTable,
  RowAction,
  type DataTableColumn,
} from "../admin-ui/data-table";
import { ErrorState } from "../admin-ui/feedback";
import {
  Checkbox,
  focusFirstInvalidField,
  FormField,
  Select,
  TextInput,
} from "../admin-ui/form";
import { Modal } from "../admin-ui/modal";
import { SearchInput } from "../ui/search-input";
import { useToast } from "../admin-ui/toast";

/*
 * Qo'shimchalar (modifier) katalogi.
 *
 * Qo'shimchani nofaol qilish tarixiy yaxlitlikni saqlab, yangi buyurtmada
 * tanlanishini to'xtatadi. Butunlay o'chirish faqat birorta mahsulotga
 * ulanmagan qo'shimcha uchun ruxsat etiladi; ulangan qo'shimcha avval
 * mahsulotlardan ajratilishi kerak.
 *
 */

type Modifier = {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  imageUrl?: string | null;
  price: string;
  isActive: boolean;
  sortOrder: number;
  _count?: { products: number };
};

type ModifierForm = {
  name: string;
  description: string;
  price: string;
  sortOrder: string;
  isActive: boolean;
};

const emptyForm: ModifierForm = {
  name: "",
  description: "",
  price: "0",
  sortOrder: "0",
  isActive: true,
};

export function AdminModifiersPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const canCreate = hasPermission(user, "MENU_CREATE");
  const canEdit = hasPermission(user, "MENU_EDIT");
  const canDelete = hasPermission(user, "MENU_DELETE");

  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("ALL");

  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ModifierForm>(emptyForm);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  /** Qaysi qator hozir serverga yozilmoqda — takroriy bosishni to'sadi. */
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkAction, setBulkAction] = useState<boolean | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState("");
  const bulkInFlight = useRef(false);

  const {
    data,
    isLoading,
    error,
    reload: load,
  } = useApiResource(
    () => apiFetch<Modifier[]>("/menu/modifiers?includeInactive=true"),
    [],
    "Qo'shimchalarni yuklab bo'lmadi.",
  );
  const modifiers = data ?? [];

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();

    return modifiers.filter((modifier) => {
      const matchesSearch =
        !needle ||
        modifier.name.toLowerCase().includes(needle) ||
        modifier.code.toLowerCase().includes(needle);
      const matchesStatus =
        status === "ALL" ||
        (status === "ACTIVE" ? modifier.isActive : !modifier.isActive);

      return matchesSearch && matchesStatus;
    });
  }, [modifiers, query, status]);

  const isFiltered = query.trim() !== "" || status !== "ALL";
  const selectable = canEdit || canDelete;
  const visibleIds = filtered
    .filter((modifier) => canEdit || (canDelete && !modifier._count?.products))
    .map((modifier) => modifier.id);
  const visibleSet = new Set(visibleIds);
  const selected = selectedIds.filter((id) => visibleSet.has(id));
  const selectedSet = new Set(selected);
  const selectedRows = filtered.filter((modifier) => selectedSet.has(modifier.id));
  const allVisibleSelected = visibleIds.length > 0 && selected.length === visibleIds.length;
  const bulkTargets = bulkAction === null ? [] : selectedRows.filter((row) => row.isActive !== bulkAction);
  const deletesAllowed = canDelete && selectedRows.length > 0 && selectedRows.every((row) => !row._count?.products);
  const busy = bulkBusy || busyId !== null || isSaving;

  function clearSelection(): void {
    setSelectedIds([]);
    setBulkFeedback("");
  }

  async function applyBulkStatus(): Promise<void> {
    if (!canEdit || bulkAction === null || bulkTargets.length === 0 || busy || bulkInFlight.current) return;
    const targetStatus = bulkAction;
    const targets = bulkTargets.slice();
    const failed: string[] = [];
    let changed = 0;
    let remaining: string[] = [];
    bulkInFlight.current = true;
    setBulkBusy(true);
    setBulkFeedback("");
    try {
      for (const [index, row] of targets.entries()) {
        try {
          await apiFetch("/menu/modifiers/" + encodeURIComponent(row.id), {
            method: "PATCH",
            body: JSON.stringify({ isActive: targetStatus }),
          });
          changed++;
        } catch (caught) {
          if (caught instanceof SessionExpiredError) {
            remaining = targets.slice(index).map((item) => item.id);
            break;
          }
          failed.push(row.id);
        }
      }
      const unfinished = [...failed, ...remaining];
      setSelectedIds(unfinished);
      const outcome = changed + " ta yangilandi. " + (unfinished.length ? unfinished.length + " ta o‘zgarmadi; ular belgilanganicha qoldi." : "");
      setBulkFeedback(outcome);
      showToast(outcome, unfinished.length ? "danger" : "success");
      setBulkAction(null);
      load();
    } finally {
      bulkInFlight.current = false;
      setBulkBusy(false);
    }
  }

  function openCreate(): void {
    setEditingId(null);
    setForm(emptyForm);
    setErrors({});
    setIsEditorOpen(true);
  }

  function openEdit(modifier: Modifier): void {
    setEditingId(modifier.id);
    setForm({
      name: modifier.name,
      description: modifier.description ?? "",
      price: String(modifier.price),
      sortOrder: String(modifier.sortOrder),
      isActive: modifier.isActive,
    });
    setErrors({});
    setIsEditorOpen(true);
  }

  async function save(): Promise<void> {
    const nextErrors: Record<string, string> = {};
    const price = Number(form.price);
    const sortOrder = Number(form.sortOrder);

    if (!form.name.trim()) {
      nextErrors.name = "Qo'shimcha nomi kiritilishi shart.";
    }

    if (form.price === "" || !Number.isFinite(price) || price < 0) {
      nextErrors.price = "Narx 0 yoki undan katta son bo'lishi kerak.";
    }

    if (!Number.isFinite(sortOrder) || sortOrder < 0) {
      nextErrors.sortOrder = "Tartib 0 yoki undan katta son bo'lishi kerak.";
    }

    setErrors(nextErrors);

    if (Object.keys(nextErrors).length > 0) {
      window.requestAnimationFrame(() =>
        focusFirstInvalidField(document.getElementById("modifier-form")),
      );
      return;
    }

    setIsSaving(true);

    try {
      if (editingId) {
        await apiFetch(`/menu/modifiers/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify({
            name: form.name.trim(),
            description: form.description.trim(),
            price,
            sortOrder,
            isActive: form.isActive,
          }),
        });
        showToast("Qo'shimcha yangilandi.", "success");
      } else {
        await apiFetch("/menu/modifiers", {
          method: "POST",
          body: JSON.stringify({
            name: form.name.trim(),
            description: form.description.trim() || undefined,
            price,
            sortOrder,
            isActive: form.isActive,
          }),
        });
        showToast("Qo'shimcha yaratildi.", "success");
      }

      setIsEditorOpen(false);
      load();
    } catch (caught) {
      if (caught instanceof SessionExpiredError) {
        return;
      }

      showToast(
        caught instanceof Error ? caught.message : "Saqlab bo'lmadi.",
        "danger",
      );
    } finally {
      setIsSaving(false);
    }
  }

  /*
   * Faollikni almashtirish QAYTARILADIGAN amal — tasdiqlash oynasi kerak
   * emas, lekin natija ko'rinishi shart: qator band bo'lganda ikkinchi
   * bosish o'tmaydi va javob toast bilan aytiladi.
   */
  async function toggleActive(modifier: Modifier): Promise<void> {
    if (!canEdit || busy || bulkInFlight.current) {
      return;
    }

    setBusyId(modifier.id);

    try {
      await apiFetch(`/menu/modifiers/${modifier.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !modifier.isActive }),
      });
      showToast(
        modifier.isActive
          ? `${modifier.name} nofaol qilindi.`
          : `${modifier.name} faollashtirildi.`,
        "success",
      );
      load();
    } catch (caught) {
      if (caught instanceof SessionExpiredError) {
        return;
      }

      showToast(
        caught instanceof Error ? caught.message : "O'zgartirib bo'lmadi.",
        "danger",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function permanentlyDeleteSelected(): Promise<void> {
    if (!deletesAllowed || busy || bulkInFlight.current) return;
    if (!window.confirm(`${selected.length} ta qo'shimchani bazadan butunlay o'chirishni tasdiqlaysizmi?`)) return;
    try {
      await apiFetch("/menu/modifiers/bulk/permanent", { method: "DELETE", body: JSON.stringify({ ids: selected }) });
      showToast("Tanlangan qo'shimchalar o'chirildi.", "success");
      setSelectedIds([]);
      load();
    } catch (caught) {
      if (caught instanceof SessionExpiredError) return;
      showToast(caught instanceof Error ? caught.message : "Qo'shimchalarni o'chirib bo'lmadi.", "danger");
    }
  }

  async function permanentlyDeleteSelectedSingle(id: string): Promise<void> {
    if (!canDelete || busy || bulkInFlight.current) return;
    if (!window.confirm("Bu qo'shimchani bazadan butunlay o'chirishni tasdiqlaysizmi?")) return;
    try {
      await apiFetch("/menu/modifiers/bulk/permanent", { method: "DELETE", body: JSON.stringify({ ids: [id] }) });
      showToast("Qo'shimcha bazadan o'chirildi.", "success");
      setSelectedIds((current) => current.filter((selectedId) => selectedId !== id));
      load();
    } catch (caught) {
      if (caught instanceof SessionExpiredError) return;
      showToast(caught instanceof Error ? caught.message : "Qo'shimchani o'chirib bo'lmadi.", "danger");
    }
  }

  const columns: DataTableColumn<Modifier>[] = [
    {
      key: "name",
      header: "Nomi",
      primary: true,
      render: (modifier) => (
        <div className="flex min-w-0 items-center gap-2">
          <AddonIcon src={modifier.imageUrl} />
          <div className="min-w-0">
            <p className="truncate font-semibold text-mz-text">{modifier.name}</p>
            <p className="truncate text-[13px] text-mz-text-muted">
              {modifier.code}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: "description",
      header: "Tavsif",
      hideOnMobile: true,
      render: (modifier) => (
        <span className="text-mz-text-muted">
          {modifier.description || "—"}
        </span>
      ),
    },
    {
      key: "price",
      header: "Narx",
      align: "right",
      render: (modifier) =>
        Number(modifier.price) > 0 ? (
          <span className="font-semibold text-mz-text">
            {formatMoney(modifier.price)}
          </span>
        ) : (
          <span className="text-mz-text-muted">Bepul</span>
        ),
    },
    {
      key: "products",
      header: "Mahsulotlarda",
      align: "right",
      render: (modifier) => `${modifier._count?.products ?? 0} ta`,
    },
    {
      key: "sortOrder",
      header: "Tartib",
      align: "right",
      hideOnMobile: true,
      render: (modifier) => modifier.sortOrder,
    },
    {
      key: "status",
      header: "Holat",
      render: (modifier) => (
        <Badge tone={modifier.isActive ? "success" : "neutral"} withDot>
          {modifier.isActive ? "Faol" : "Nofaol"}
        </Badge>
      ),
    },
  ];

  return (
    <div className="grid gap-4">
      {error ? <ErrorState message={error} onRetry={() => load()} /> : null}

      <Card className="[&_td]:py-2" id="admin-modifier-list">
        <CardHeader
          description={isLoading || busy ? "Yangilanmoqda." : filtered.length + " / " + modifiers.length + " ta qo‘shimcha"}
          title="Qo'shimchalar katalogi"
          {...(canCreate ? {
            actions: <Button disabled={busy} onClick={openCreate} size="sm">Yangi qo&apos;shimcha</Button>,
          } : {})}
        />

        <div className="grid min-w-0 grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-end gap-2 border-b border-mz-border p-2 md:grid-cols-[minmax(0,24rem)_minmax(0,11rem)_auto] md:justify-start">
          <div className="min-w-0">
            <SearchInput
              aria-label="Qo'shimchalarni qidirish"
              disabled={busy}
              placeholder="Nomi yoki kodi"
              value={query}
              onChange={(event) => { clearSelection(); setQuery(event.target.value); }}
            />
          </div>
          <div className="min-w-0">
            <FormField label="Holat">
              {(props) => (
                <Select
                  {...props}
                  value={status}
                  disabled={busy}
                  onChange={(event) => { clearSelection(); setStatus(event.target.value); }}
                >
                  <option value="ALL">Barchasi</option>
                  <option value="ACTIVE">Faol</option>
                  <option value="INACTIVE">Nofaol</option>
                </Select>
              )}
            </FormField>
          </div>
          {isFiltered ? (
            <Button
              onClick={() => {
                clearSelection();
                setQuery("");
                setStatus("ALL");
              }}
              disabled={busy}
              className="col-span-2 justify-self-start md:col-span-1" size="sm" variant="ghost"
            >
              Tozalash
            </Button>
          ) : null}
        </div>

        {selectable && visibleIds.length > 0 ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-mz-border px-2 py-1">
            <label className="flex min-h-11 items-center gap-2 px-1 text-sm font-medium md:min-h-9">
              <input
                checked={allVisibleSelected}
                className="size-4 accent-mz-info"
                disabled={busy}
                onChange={() => {
                  setBulkFeedback("");
                  setSelectedIds(allVisibleSelected ? [] : visibleIds);
                }}
                ref={(input) => { if (input) input.indeterminate = selected.length > 0 && !allVisibleSelected; }}
                type="checkbox"
              />
              {isFiltered ? "Filtrdagi barchasini belgilash" : "Barchasini belgilash"}
            </label>
            {selected.length > 0 ? (
              <>
                <span aria-live="polite" className="text-sm text-mz-text-muted">{selected.length} ta tanlandi</span>
                {canEdit ? (
                  <>
                    <Button disabled={busy || !selectedRows.some((row) => !row.isActive)} onClick={() => setBulkAction(true)} size="sm" variant="secondary">Faollashtirish</Button>
                    <Button disabled={busy || !selectedRows.some((row) => row.isActive)} onClick={() => setBulkAction(false)} size="sm" variant="secondary">Nofaol qilish</Button>
                  </>
                ) : null}
                {deletesAllowed ? <Button disabled={busy} onClick={() => void permanentlyDeleteSelected()} size="sm" variant="danger">Butunlay o&apos;chirish</Button> : null}
                <Button disabled={busy} onClick={clearSelection} size="sm" variant="ghost">Belgilarni tozalash</Button>
              </>
            ) : null}
          </div>
        ) : null}
        {bulkFeedback ? <p className="border-b border-mz-border px-3 py-2 text-sm" role="status">{bulkFeedback}</p> : null}

        {filtered.length > 0 && !(isLoading && !data) ? (
          <ul aria-label="Qo'shimchalar katalogi" className="divide-y divide-mz-border md:hidden">
            {filtered.map((modifier) => {
              const checked = selectedSet.has(modifier.id);
              const name = modifier.name;
              return (
                <li className="flex min-w-0 items-center gap-1 py-1 pr-1 data-[checked=true]:bg-mz-surface-sunken" data-checked={checked} key={modifier.id}>
                  {selectable ? (
                    <label className="grid size-11 shrink-0 place-items-center">
                      <input
                        aria-label={name + " - tanlash"}
                        checked={checked}
                        className="size-4 accent-mz-info"
                        disabled={busy || !visibleSet.has(modifier.id)}
                        onChange={() => setSelectedIds(checked ? selected.filter((id) => id !== modifier.id) : [...selected, modifier.id])}
                        type="checkbox"
                      />
                    </label>
                  ) : <span className="w-2 shrink-0" />}
                  <AddonIcon src={modifier.imageUrl} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-mz-text" title={name}>{name}</p>
                    <p className="truncate text-xs text-mz-text-muted" title={modifier.code}>{modifier.code}</p>
                    <p className="text-xs text-mz-text-muted">
                      <span className="font-semibold text-mz-text">{Number(modifier.price) > 0 ? formatMoney(modifier.price) : "Bepul"}</span>
                      {" · "}{modifier._count?.products ?? 0} mahsulot
                    </p>
                    <p className={modifier.isActive ? "text-xs font-medium text-mz-success" : "text-xs text-mz-text-muted"}>{modifier.isActive ? "Faol" : "Nofaol"}</p>
                  </div>
                  <div className="flex shrink-0">
                    {canEdit && !busy ? <RowAction icon="pencil" label={name + " - tahrirlash"} onClick={() => openEdit(modifier)} /> : null}
                    {canEdit && !busy ? <RowAction icon={modifier.isActive ? "close" : "check"} label={name + (modifier.isActive ? " - nofaol qilish" : " - faollashtirish")} onClick={() => void toggleActive(modifier)} /> : null}
                    {canDelete && !modifier._count?.products && !busy ? <RowAction icon="trash" label={name + " - bazadan butunlay o'chirish"} onClick={() => void permanentlyDeleteSelectedSingle(modifier.id)} tone="danger" /> : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}
        <div className={filtered.length > 0 && !(isLoading && !data) ? "hidden md:block" : ""}>
          <DataTable
            caption="Qo'shimchalar katalogi"
            columns={columns}
            selectable={selectable}
            selectedKeys={selected}
            onSelectionChange={(keys) => { if (!busy) setSelectedIds(keys); }}
            selectionDisabled={(modifier: Modifier) => busy || !visibleSet.has(modifier.id)}
            emptyDescription={isFiltered ? "Qidiruv yoki holat filtrini o'zgartirib ko'ring." : "Qo'shimcha yarating, so'ng uni mahsulotga biriktiring."}
            emptyIcon={isFiltered ? "search" : "inbox"}
            emptyTitle={isFiltered ? "Mos qo'shimcha topilmadi" : "Qo'shimcha yo'q"}
            getRowKey={(modifier) => modifier.id}
            isLoading={isLoading && !data}
            rows={filtered}
            {...(canEdit || canDelete ? {
              rowActions: (modifier: Modifier) => !busy ? (
                <>
                  {canEdit ? <RowAction icon="pencil" label={modifier.name + " - tahrirlash"} onClick={() => openEdit(modifier)} /> : null}
                  {canEdit ? <RowAction
                    icon={modifier.isActive ? "close" : "check"}
                    label={modifier.name + (modifier.isActive ? " - nofaol qilish" : " - faollashtirish")}
                    onClick={() => void toggleActive(modifier)}
                  /> : null}
                  {canDelete && !modifier._count?.products ? <RowAction
                    icon="trash"
                    label={modifier.name + " - bazadan butunlay o'chirish"}
                    onClick={() => void permanentlyDeleteSelectedSingle(modifier.id)}
                    tone="danger"
                  /> : null}
                </>
              ) : null,
            } : {})}
          />
        </div>
      </Card>

      <Modal
        dismissOnBackdrop={false}
        isOpen={bulkAction !== null}
        onClose={() => { if (!bulkBusy) setBulkAction(null); }}
        title={bulkAction ? "Qo'shimchalarni faollashtirish" : "Qo'shimchalarni nofaol qilish"}
        footer={
          <>
            <Button disabled={bulkBusy} onClick={() => setBulkAction(null)} variant="ghost">Bekor qilish</Button>
            <Button disabled={!bulkTargets.length} isLoading={bulkBusy} data-form-error-trigger onClick={() => void applyBulkStatus()}>{bulkAction ? "Faollashtirish" : "Nofaol qilish"}</Button>
          </>
        }
      >
        <p className="text-sm text-mz-text">
          {bulkTargets.length} ta qo&apos;shimchaning holati yangilanadi.{" "}
          {bulkAction ? "Ularni yangi buyurtmalarda tanlash mumkin bo‘ladi." : "Ular yangi buyurtmalarda tanlanmaydi."}
        </p>
      </Modal>

      <Modal
        dismissOnBackdrop={false}
        footer={
          <>
            <Button onClick={() => setIsEditorOpen(false)} variant="ghost">
              Bekor qilish
            </Button>
            <Button isLoading={isSaving} data-form-error-trigger onClick={() => void save()} size="lg">
              Saqlash
            </Button>
          </>
        }
        isOpen={isEditorOpen}
        onClose={() => setIsEditorOpen(false)}
        title={editingId ? "Qo'shimchani tahrirlash" : "Yangi qo'shimcha"}
      >
        <div className="grid gap-3" id="modifier-form">
          <FormField
            label="Nomi"
            required
            {...(errors.name ? { error: errors.name } : {})}
          >
            {(props) => (
              <TextInput
                {...props}
                maxLength={80}
                value={form.name}
                onChange={(event) =>
                  setForm({ ...form, name: event.target.value })
                }
              />
            )}
          </FormField>

          <FormField
            label="Tavsif"
          >
            {(props) => (
              <TextInput
                {...props}
                maxLength={500}
                onChange={(event) =>
                  setForm({ ...form, description: event.target.value })
                }
                value={form.description}
              />
            )}
          </FormField>

          <FormField
            hint="0 bo'lsa qo'shimcha bepul"
            label="Narx (so'm)"
            {...(errors.price ? { error: errors.price } : {})}
          >
            {(props) => (
              <TextInput
                {...props}
                min={0}
                type="number"
                value={form.price}
                onChange={(event) =>
                  setForm({ ...form, price: event.target.value })
                }
              />
            )}
          </FormField>

          <FormField
            hint="Kichik raqam yuqorida turadi"
            label="Saralash tartibi"
            {...(errors.sortOrder ? { error: errors.sortOrder } : {})}
          >
            {(props) => (
              <TextInput
                {...props}
                min={0}
                type="number"
                value={form.sortOrder}
                onChange={(event) =>
                  setForm({ ...form, sortOrder: event.target.value })
                }
              />
            )}
          </FormField>
          <Checkbox
            boxed
            checked={form.isActive}
            description="Nofaol qo'shimcha yangi buyurtmalarda tanlanmaydi"
            label="Faol"
            onChange={(checked) => setForm({ ...form, isActive: checked })}
          />
        </div>
      </Modal>
    </div>
  );
}
