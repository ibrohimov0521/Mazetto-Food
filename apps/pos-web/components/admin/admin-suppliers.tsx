"use client";

import { DirectoryDisclosure } from "./directory-disclosure";

import { FormEvent, useMemo, useRef, useState } from "react";
import { apiFetch, SessionExpiredError } from "../../lib/api";
import { useApiResource } from "../../lib/use-api-resource";
import { canSwitchBranch } from "../../lib/admin-nav";
import { hasPermission } from "../../lib/auth";
import { useAuth } from "../auth/auth-provider";
import { Badge } from "../admin-ui/badge";
import { Button } from "../admin-ui/button";
import { Card, CardBody, CardHeader } from "../admin-ui/card";
import {
  DataTable,
  RowAction,
  type DataTableColumn,
} from "../admin-ui/data-table";
import { ErrorState } from "../admin-ui/feedback";
import {
  FilterBar,
  focusFirstInvalidField,
  FormField,
  Select,
  TextInput,
} from "../admin-ui/form";
import { Modal } from "../admin-ui/modal";
import { InfoBox, StatGrid } from "../admin-ui/stat-box";
import { useToast } from "../admin-ui/toast";

/*
 * Yetkazib beruvchilar.
 *
 * Backend `/suppliers` list / create / update / soft-delete beradi.
 * `GET /suppliers/:id` YO'Q, xarid buyurtmasi, yetkazish hujjati va
 * yetkazib beruvchi qarzi ham YO'Q — `Supplier` modelida faqat aloqa
 * ma'lumoti bor va `StockMovement` da `supplierId` mavjud emas, ya'ni
 * kelgan zaxirani yetkazib beruvchiga bog'lash imkoni yo'q. Shuning uchun
 * bu ekran ATAYLAB aloqa kartotekasi: "Xarid buyurtmasi" yoki "Qarz"
 * bo'limi bo'lsa, u bo'sh tugmalardan iborat bo'lardi.
 *
 * `DELETE /suppliers/:id` — `isActive: false`, ya'ni ARXIVLASH. Ro'yxat
 * esa faqat faol yozuvlarni qaytaradi, ya'ni arxivlangandan keyin uni
 * qaytarishning yo'li yo'q: `PATCH { isActive: true }` mavjud, lekin
 * arxivlangan yozuvni KO'RSATADIGAN endpoint yo'q. Tasdiqlash oynasi
 * shuni ochiq aytadi.
 *
 * Sahifalash yo'q: backend `take: 200` ni qotirib qo'ygan va `offset`
 * qabul qilmaydi. 200 qator kelganda ekran ogohlantiradi — jimgina
 * kesib tashlash noto'g'ri son ko'rsatardi.
 */

const HARD_LIMIT = 200;

type Supplier = {
  id: string;
  branchId?: string | null;
  name: string;
  phone?: string | null;
  address?: string | null;
  isActive: boolean;
};

type SupplierForm = {
  name: string;
  phone: string;
  address: string;
  branchId: string;
};

type SupplierErrors = Partial<Record<keyof SupplierForm, string>>;

type Branch = { id: string; code: string; name: string };

const emptyForm: SupplierForm = {
  name: "",
  phone: "",
  address: "",
  branchId: "",
};

export function AdminSuppliersPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const isGlobalScope = canSwitchBranch(user);
  const canCreate = hasPermission(user, "INVENTORY_CREATE");
  const canEdit = hasPermission(user, "INVENTORY_EDIT");

  const [query, setQuery] = useState("");
  const [branchId, setBranchId] = useState("");

  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<SupplierForm>(emptyForm);
  const [errors, setErrors] = useState<SupplierErrors>({});
  const [isSaving, setIsSaving] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Supplier | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const formRef = useRef<HTMLFormElement>(null);

  const {
    data,
    isLoading,
    error,
    reload: load,
  } = useApiResource<Supplier[]>(
    () =>
      apiFetch<Supplier[]>(
        `/suppliers${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ""}`,
      ),
    [branchId],
    "Yetkazib beruvchilarni yuklab bo'lmadi.",
  );
  const suppliers = data ?? [];

  const { data: branchData } = useApiResource<Branch[]>(
    () => (isGlobalScope ? apiFetch<Branch[]>("/branches") : Promise.resolve([])),
    [isGlobalScope],
    "Filiallarni yuklab bo'lmadi.",
  );
  const branches = branchData ?? [];

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();

    if (!needle) {
      return suppliers;
    }

    return suppliers.filter((supplier) =>
      [supplier.name, supplier.phone, supplier.address]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(needle),
    );
  }, [query, suppliers]);

  const stats = useMemo(
    () => ({
      total: suppliers.length,
      withPhone: suppliers.filter((supplier) => supplier.phone).length,
      global: suppliers.filter((supplier) => !supplier.branchId).length,
    }),
    [suppliers],
  );

  function openCreate(): void {
    setEditingId(null);
    setForm({ ...emptyForm, branchId: branchId || "" });
    setErrors({});
    setIsEditorOpen(true);
  }

  function openEdit(supplier: Supplier): void {
    setEditingId(supplier.id);
    setForm({
      name: supplier.name,
      phone: supplier.phone ?? "",
      address: supplier.address ?? "",
      /* Backend `branchId` ni O'ZGARTIRMAYDI — shu sababdan faqat ko'rsatiladi. */
      branchId: supplier.branchId ?? "",
    });
    setErrors({});
    setIsEditorOpen(true);
  }

  function validate(draft: SupplierForm): SupplierErrors {
    const next: SupplierErrors = {};

    if (!draft.name.trim()) {
      next.name = "Nomi kerak.";
    } else if (draft.name.trim().length > 120) {
      next.name = "Nomi 120 belgidan oshmasligi kerak.";
    }

    if (draft.phone.trim().length > 40) {
      next.phone = "Telefon 40 belgidan oshmasligi kerak.";
    }

    if (draft.address.trim().length > 300) {
      next.address = "Manzil 300 belgidan oshmasligi kerak.";
    }

    return next;
  }

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    const nextErrors = validate(form);
    setErrors(nextErrors);

    if (Object.keys(nextErrors).length > 0) {
      requestAnimationFrame(() => focusFirstInvalidField(formRef.current));
      return;
    }

    setIsSaving(true);

    const payload = {
      name: form.name.trim(),
      ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
      ...(form.address.trim() ? { address: form.address.trim() } : {}),
    };

    try {
      if (editingId) {
        await apiFetch(`/suppliers/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        showToast("Yetkazib beruvchi yangilandi.", "success");
      } else {
        await apiFetch("/suppliers", {
          method: "POST",
          body: JSON.stringify({
            ...payload,
            /* Filial berilmasa yozuv UMUMIY bo'ladi (`branchId: null`). */
            ...(form.branchId ? { branchId: form.branchId } : {}),
          }),
        });
        showToast("Yetkazib beruvchi qo'shildi.", "success");
      }

      setIsEditorOpen(false);
      load();
    } catch (caught) {
      if (caught instanceof SessionExpiredError) {
        return;
      }

      setErrors({
        name: caught instanceof Error ? caught.message : "Saqlab bo'lmadi.",
      });
      requestAnimationFrame(() => focusFirstInvalidField(formRef.current));
    } finally {
      setIsSaving(false);
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!pendingDelete) {
      return;
    }

    setIsArchiving(true);

    try {
      await apiFetch("/suppliers/bulk", {
        method: "DELETE",
        body: JSON.stringify({ ids: [pendingDelete.id] }),
      });
      showToast(`${pendingDelete.name} bazadan butunlay o'chirildi.`, "success");
      setPendingDelete(null);
      load();
    } catch (caught) {
      if (caught instanceof SessionExpiredError) {
        return;
      }

      showToast(
        caught instanceof Error ? caught.message : "O'chirib bo'lmadi.",
        "danger",
      );
    } finally {
      setIsArchiving(false);
    }
  }

  async function deleteSelected(): Promise<void> {
    if (!selectedIds.length) return;
    if (!window.confirm(`${selectedIds.length} ta yetkazib beruvchini bazadan butunlay o'chirishni tasdiqlaysizmi?`)) return;
    setIsArchiving(true);
    try {
      await apiFetch("/suppliers/bulk", {
        method: "DELETE",
        body: JSON.stringify({ ids: selectedIds }),
      });
      setSelectedIds([]);
      showToast(`${selectedIds.length} ta yetkazib beruvchi o'chirildi.`, "success");
      load();
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "Yetkazib beruvchilarni o'chirib bo'lmadi.", "danger");
    } finally {
      setIsArchiving(false);
    }
  }

  const [detail, setDetail] = useState<Supplier | null>(null);
  const columns: DataTableColumn<Supplier>[] = [
    {
      key: "name",
      header: "Nomi",
      primary: true,
      render: (supplier) => (
        <span className="block min-w-0">
          <span className="block truncate font-semibold text-mz-text">{supplier.name}</span>
          <span className="block truncate text-xs text-mz-text-muted md:hidden">
            {[supplier.phone, supplier.branchId ? "Filial" : "Umumiy"].filter(Boolean).join(" · ")}
          </span>
        </span>
      ),
    },
    {
      key: "phone",
      header: "Telefon",
      hideOnMobile: true,
      render: (supplier) =>
        supplier.phone ? (
          <a
            className="tabular-nums text-mz-info underline decoration-dotted"
            href={`tel:${supplier.phone}`}
          >
            {supplier.phone}
          </a>
        ) : (
          <span className="text-mz-text-faint">—</span>
        ),
    },
    {
      key: "address",
      header: "Manzil",
      hideOnMobile: true,
      render: (supplier) => supplier.address ?? "—",
    },
    {
      key: "scope",
      header: "Qamrov",
      hideOnMobile: true,
      render: (supplier) => (
        <Badge tone={supplier.branchId ? "info" : "neutral"}>
          {supplier.branchId ? "Filial" : "Umumiy"}
        </Badge>
      ),
    },
  ];

  return (
    <div className="grid gap-5">
      {error ? <ErrorState message={error} onRetry={() => load()} /> : null}

      <Card>
        <CardHeader
          actions={
            <div className="flex flex-wrap gap-2">
              {canEdit && selectedIds.length ? (
                <Button onClick={() => void deleteSelected()} size="lg" variant="danger">
                  {selectedIds.length} ta o&apos;chirish
                </Button>
              ) : null}
              {canCreate ? (
                <Button onClick={openCreate} size="lg">
                  Yangi yetkazib beruvchi
                </Button>
              ) : null}
            </div>
          }
          description="Aloqa kartotekasi — xarid buyurtmasi va qarz hisobi hali yo'q"
          title="Yetkazib beruvchilar"
        />

        <FilterBar>
          <div className="min-w-0 flex-1 basis-full md:basis-auto">
            <FormField label="Qidirish">
              {(props) => (
                <TextInput
                  {...props}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Nomi, telefoni yoki manzili"
                  type="search"
                  value={query}
                />
              )}
            </FormField>
          </div>

          {isGlobalScope ? (
            <DirectoryDisclosure
              className="w-full rounded-mz-control border border-mz-border bg-mz-surface md:w-auto"
              title={branchId ? "Filial filtri · faol" : "Filial filtri"}
            >
              <FormField label="Filial">
                {(props) => (
                  <Select
                    {...props}
                    onChange={(event) => setBranchId(event.target.value)}
                    value={branchId}
                  >
                    <option value="">Barcha filiallar</option>
                    {branches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>
            </DirectoryDisclosure>
          ) : null}
        </FilterBar>

        <DataTable
          caption="Yetkazib beruvchilar"
          columns={columns}
          emptyDescription={
            suppliers.length > 0
              ? "Qidiruvga mos yozuv yo'q."
              : "Yangi yetkazib beruvchi qo'shing."
          }
          emptyIcon="truck"
          emptyTitle="Yetkazib beruvchi topilmadi"
          getRowKey={(supplier) => supplier.id}
          isLoading={isLoading}
          rows={filtered}
          selectable={canEdit}
          selectedKeys={selectedIds}
          onSelectionChange={setSelectedIds}
          rowActions={(supplier) => (
            <>
              <RowAction icon="eye" label={`${supplier.name} — ma'lumotlar`} onClick={() => setDetail(supplier)} />
              {canEdit ? (
                <>
                  <RowAction icon="pencil" label={`${supplier.name} — tahrirlash`} onClick={() => openEdit(supplier)} />
                  <RowAction icon="trash" label={`${supplier.name} — bazadan butunlay o'chirish`} onClick={() => setPendingDelete(supplier)} tone="danger" />
                </>
              ) : null}
            </>
          )}
        />

        {suppliers.length >= HARD_LIMIT ? (
          <CardBody className="border-t border-mz-border">
            <p className="rounded-mz-control border border-mz-border border-l-4 border-l-mz-warning bg-mz-surface px-3 py-2 text-[13px] text-mz-text-muted">
              Server bir so&apos;rovda ko&apos;pi bilan {HARD_LIMIT} yozuv
              qaytaradi va sahifalashni qo&apos;llab-quvvatlamaydi — ro&apos;yxat
              to&apos;liq bo&apos;lmasligi mumkin. Filial filtri bilan
              toraytirib ko&apos;ring.
            </p>
          </CardBody>
        ) : null}
      </Card>

      <DirectoryDisclosure className="rounded-mz-control border border-mz-border" title="Yetkazib beruvchilar statistikasi">
        <StatGrid>
          <InfoBox
            icon="truck"
            label="Faol yetkazib beruvchi"
            value={`${stats.total} ta`}
          />
          <InfoBox
            icon="bell"
            label="Telefoni bor"
            tone={stats.withPhone < stats.total ? "warning" : "success"}
            value={`${stats.withPhone} ta`}
          />
          <InfoBox
            description="Barcha filiallar uchun"
            icon="building"
            label="Umumiy yozuv"
            value={`${stats.global} ta`}
          />
          <InfoBox
            description="Qidiruvdan keyin"
            icon="filter"
            label="Ko'rsatilgan"
            value={`${filtered.length} ta`}
          />
        </StatGrid>
      </DirectoryDisclosure>

      <Modal isOpen={detail !== null} onClose={() => setDetail(null)} title={detail?.name ?? "Yetkazib beruvchi"}>
        {detail ? (
          <dl className="grid gap-2 text-sm">
            <div><dt className="font-semibold">Telefon</dt><dd>{detail.phone ? <a className="inline-flex min-h-11 items-center underline" href={`tel:${detail.phone}`}>{detail.phone}</a> : "Kiritilmagan"}</dd></div>
            <div><dt className="font-semibold">Manzil</dt><dd className="break-words">{detail.address ?? "Kiritilmagan"}</dd></div>
            <div><dt className="font-semibold">Qamrov</dt><dd>{detail.branchId ? "Filial" : "Umumiy"}</dd></div>
          </dl>
        ) : null}
      </Modal>
      <Modal
        dismissOnBackdrop={false}
        footer={
          <>
            <Button onClick={() => setIsEditorOpen(false)} variant="ghost">
              Bekor qilish
            </Button>
            <Button
              form="supplier-form"
              isLoading={isSaving}
              size="lg"
              type="submit"
            >
              Saqlash
            </Button>
          </>
        }
        isOpen={isEditorOpen}
        onClose={() => setIsEditorOpen(false)}
        title={
          editingId
            ? "Yetkazib beruvchini tahrirlash"
            : "Yangi yetkazib beruvchi"
        }
      >
        <form
          className="grid gap-3"
          id="supplier-form"
          onSubmit={save}
          ref={formRef}
        >
          <FormField
            {...(errors.name ? { error: errors.name } : {})}
            label="Nomi"
            required
          >
            {(props) => (
              <TextInput
                {...props}
                maxLength={120}
                onChange={(event) =>
                  setForm({ ...form, name: event.target.value })
                }
                value={form.name}
              />
            )}
          </FormField>

          <FormField
            {...(errors.phone ? { error: errors.phone } : {})}
            hint="Masalan: +998901234567"
            label="Telefon"
          >
            {(props) => (
              <TextInput
                {...props}
                inputMode="tel"
                maxLength={40}
                onChange={(event) =>
                  setForm({ ...form, phone: event.target.value })
                }
                type="tel"
                value={form.phone}
              />
            )}
          </FormField>

          <FormField
            {...(errors.address ? { error: errors.address } : {})}
            label="Manzil"
          >
            {(props) => (
              <TextInput
                {...props}
                maxLength={300}
                onChange={(event) =>
                  setForm({ ...form, address: event.target.value })
                }
                value={form.address}
              />
            )}
          </FormField>

          {isGlobalScope && !editingId ? (
            <FormField
              hint="Bo'sh qoldirilsa yozuv barcha filiallar uchun umumiy bo'ladi. Keyinchalik o'zgartirilmaydi."
              label="Filial"
            >
              {(props) => (
                <Select
                  {...props}
                  onChange={(event) =>
                    setForm({ ...form, branchId: event.target.value })
                  }
                  value={form.branchId}
                >
                  <option value="">Umumiy (barcha filiallar)</option>
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          ) : null}

          {editingId ? (
            <p className="text-[13px] text-mz-text-muted">
              Qamrov (filial yoki umumiy) yaratilgandan keyin
              o&apos;zgartirilmaydi — backend `branchId` ni qabul qilmaydi.
            </p>
          ) : null}
        </form>
      </Modal>

      <Modal
        description="Yozuv bazadan butunlay o'chiriladi. Bog'langan tarix mavjud bo'lsa, server o'chirishni rad etadi."
        footer={
          <>
            <Button onClick={() => setPendingDelete(null)} variant="ghost">
              Bekor qilish
            </Button>
            <Button
              isLoading={isArchiving}
              onClick={() => void confirmDelete()}
              size="lg"
              variant="danger"
            >
              Butunlay o'chirish
            </Button>
          </>
        }
        isOpen={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        title="Butunlay o'chirishni tasdiqlang"
      >
        <div className="grid gap-3">
          <p className="text-sm text-mz-text">
            <span className="font-semibold">{pendingDelete?.name}</span>{" "}
            bazadan butunlay o&apos;chiriladi va ro&apos;yxatda ko&apos;rinmaydi.
          </p>
          <p className="rounded-mz-control border border-mz-border border-l-4 border-l-mz-warning bg-mz-surface px-3 py-2 text-[13px] text-mz-text-muted">
            Bu amalni panel orqali qaytarib bo&apos;lmaydi. Bog&apos;langan zaxira
            harakatlari mavjud bo&apos;lsa, server ma&apos;lumotlar tarixini saqlash
            uchun o&apos;chirishni rad etadi.
          </p>
        </div>
      </Modal>
    </div>
  );
}
