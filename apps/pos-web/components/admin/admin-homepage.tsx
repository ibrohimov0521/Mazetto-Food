"use client";

import Link from "next/link";

import { FormEvent, useState } from "react";
import { apiFetch, SessionExpiredError } from "../../lib/api";
import { useApiResource } from "../../lib/use-api-resource";
import { formatDateTime } from "../../lib/order-display";
import { productImage } from "../../lib/media";
import { Badge } from "../admin-ui/badge";
import { Button } from "../admin-ui/button";
import { Card, CardHeader } from "../admin-ui/card";
import {
  DataTable,
  RowAction,
  type DataTableColumn,
} from "../admin-ui/data-table";
import { ErrorState, Skeleton } from "../admin-ui/feedback";
import { Checkbox, FormField, TextInput, Textarea } from "../admin-ui/form";
import { ImageDropzone } from "../admin-ui/image-dropzone";
import { Modal } from "../admin-ui/modal";
import { Tabs, type TabItem } from "../admin-ui/tabs";
import { useToast } from "../admin-ui/toast";

import { CatalogPickerField } from "./catalog-picker";
import { AdminHomepageSections, type HomepageSectionsData } from "./admin-homepage-sections";

type HomepageItem = {
  id: string;
  title: string;
  productId?: string | null;
  subtitle?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  mobileImageUrl?: string | null;
  product?: { imageUrl?: string | null; sellingPrice?: string | number } | null;
  category?: { imageUrl?: string | null } | null;
  targetUrl?: string | null;
  ctaLabel?: string | null;
  badge?: string | null;
  discountPercent?: string | number | null;
  sortOrder: number;
  isActive: boolean;
  startAt?: string | null;
  endAt?: string | null;
};

type EntityKind = "hero" | "promotion";
type HomepageTab = EntityKind | "sections";
type ArtworkSlot = "imageUrl" | "mobileImageUrl";

const artworkSlots = [
  { field: "imageUrl", label: "Kompyuter", promotionProfile: "homepageDesktop", photoProfile: "homepagePhotoDesktop" },
  { field: "mobileImageUrl", label: "Telefon", promotionProfile: "homepageMobile", photoProfile: "homepagePhotoMobile" },
] as const;

type FormState = {
  productId: string;
  title: string;
  body: string;
  imageUrl: string;
  mobileImageUrl: string;
  targetUrl: string;
  ctaLabel: string;
  badge: string;
  discountPercent: string;
  sortOrder: string;
  startAt: string;
  endAt: string;
  isActive: boolean;
};

const emptyForm: FormState = {
  productId: "",
  title: "",
  body: "",
  imageUrl: "",
  mobileImageUrl: "",
  targetUrl: "",
  ctaLabel: "",
  badge: "",
  discountPercent: "",
  sortOrder: "0",
  startAt: "",
  endAt: "",
  isActive: true,
};

const endpoints: Record<EntityKind, string> = {
  hero: "/homepage/hero-slides",
  promotion: "/homepage/promotions",
};

const tabs: TabItem[] = [
  { key: "hero", label: "Slaydlar" },
  { key: "promotion", label: "Aksiyalar" },
  { key: "sections", label: "Tartib" },
];

/**
 * Hero slaydda matn maydoni `subtitle`, aksiyada `description` deb ataladi.
 * Ikkalasi ham ixtiyoriy, shuning uchun strukturaviy tip orqali o'qiymiz.
 */
function bodyText(item: HomepageItem): string | null {
  return item.subtitle ?? item.description ?? null;
}

/**
 * ISO vaqt → `datetime-local` qiymati (mahalliy vaqt mintaqasida).
 *
 * `<input type="datetime-local">` MAHALLIY vaqt kutadi; ISO satrni
 * to'g'ridan-to'g'ri berish input'ni bo'sh qoldiradi.
 */
function toLocalInput(value: string | null | undefined): string {
  if (!value) {
    return "";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const offsetMs = date.getTimezoneOffset() * 60_000;

  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

/**
 * `datetime-local` qiymati → to'liq ISO.
 *
 * Mintaqa siljishi ATAYLAB brauzerda hisoblanadi: xom `2026-09-12T10:30`
 * yuborilsa uni `new Date()` SERVER mintaqasida o'qiydi va aksiya admin
 * kutgan vaqtda emas, boshqa vaqtda yonardi.
 */
function toIso(value: string): string | null {
  if (!value) {
    return null;
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function AdminHomepagePage() {
  const { showToast } = useToast();

  const [tab, setTab] = useState<HomepageTab>("hero");
  const [editorKind, setEditorKind] = useState<EntityKind | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [initialForm, setInitialForm] = useState<FormState>(emptyForm);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [previewSlot, setPreviewSlot] = useState<ArtworkSlot>("imageUrl");
  const [uploads, setUploads] = useState({ imageUrl: false, mobileImageUrl: false });
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [pendingDelete, setPendingDelete] = useState<{
    kind: EntityKind;
    id: string;
    title: string;
  } | null>(null);

  const {
    data,
    isLoading,
    error,
    reload: load,
    reloadAndWait,
  } = useApiResource(
    () =>
      Promise.all([
        apiFetch<HomepageItem[]>(endpoints.hero),
        apiFetch<HomepageItem[]>(endpoints.promotion),
        apiFetch<HomepageSectionsData>("/homepage/sections"),
      ]),
    [],
    "Bosh sahifa kontentini yuklab bo'lmadi.",
  );

  const slides = data?.[0] ?? [];
  const promotions = data?.[1] ?? [];
  const rows = tab === "hero" ? slides : promotions;
  const sectionData = data?.[2];
  const selectedProduct = sectionData?.products.find((product) => product.id === form.productId);
  const editingItem = editorKind
    ? (editorKind === "hero" ? slides : promotions).find((item) => item.id === editingId)
    : undefined;
  const isPhotoEditor = editorKind === "hero";
  const uploading = uploads.imageUrl || uploads.mobileImageUrl;
  const editorBusy = isSaving || uploading;
  const editorDirty = JSON.stringify(form) !== JSON.stringify(initialForm);

  function openCreate(kind: EntityKind): void {
    setEditorKind(kind);
    setPreviewSlot("imageUrl");
    setEditingId(null);
    setErrors({});
    const items = kind === "hero" ? slides : promotions;
    const lastOrder = items.reduce((last, item) => Math.max(last, item.sortOrder), -1);
    const draft = { ...emptyForm, sortOrder: String(lastOrder + 1) };
    setInitialForm(draft);
    setForm(draft);
  }

  function openEdit(kind: EntityKind, item: HomepageItem): void {
    setEditorKind(kind);
    setPreviewSlot("imageUrl");
    setEditingId(item.id);
    setErrors({});
    const draft: FormState = {
      productId: item.productId ?? "",
      title: item.title,
      body: bodyText(item) ?? "",
      imageUrl: item.imageUrl ?? "",
      mobileImageUrl: item.mobileImageUrl ?? "",
      targetUrl: item.targetUrl ?? "",
      ctaLabel: item.ctaLabel ?? "",
      badge: item.badge ?? "",
      discountPercent:
        item.discountPercent === null || item.discountPercent === undefined
          ? ""
          : String(item.discountPercent),
      sortOrder: String(item.sortOrder),
      startAt: toLocalInput(item.startAt),
      endAt: toLocalInput(item.endAt),
      isActive: item.isActive,
    };
    setInitialForm(draft);
    setForm(draft);
  }

  function closeEditor(): void {
    setEditorKind(null);
    setEditingId(null);
    setErrors({});
  }

  function validate(): Record<string, string> {
    const next: Record<string, string> = {};

    if (!form.title.trim()) {
      next.title = isPhotoEditor ? "Slayd nomini kiriting." : "Sarlavha kiritilishi shart.";
    }

    const sortOrder = Number(form.sortOrder);

    if (!Number.isInteger(sortOrder) || sortOrder < 0) {
      next.sortOrder =
        "Tartib raqami 0 yoki undan katta butun son bo'lishi kerak.";
    }

    if (isPhotoEditor && form.isActive && !form.imageUrl.trim() && !form.mobileImageUrl.trim() && !selectedProduct?.imageUrl && !(form.productId === editingItem?.productId && editingItem?.product?.imageUrl)) {
      next.artwork = "Faol slayd uchun kamida bitta rasm yuklang yoki rasm manzilini kiriting.";
    }

    if (!isPhotoEditor && form.discountPercent.trim()) {
      const discount = Number(form.discountPercent);

      if (!Number.isFinite(discount) || discount < 0 || discount > 100) {
        next.discountPercent = "Chegirma 0–100 oralig'ida bo'lishi kerak.";
      }
    }

    const addressFields = isPhotoEditor ? ["imageUrl", "mobileImageUrl"] as const : ["imageUrl", "mobileImageUrl", "targetUrl"] as const;
    for (const field of addressFields) {
      const value = form[field].trim();
      if (value && !validHomepageAddress(value)) {
        next[field] = "Sayt ichidagi / bilan boshlanadigan yo‘l yoki to‘liq http(s) manzil kiriting.";
      }
    }

    if (form.startAt && form.endAt && form.startAt >= form.endAt) {
      next.endAt = "Tugash vaqti boshlanish vaqtidan keyin bo'lishi kerak.";
    }

    return next;
  }

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    if (!editorKind || editorBusy || !editorDirty) {
      return;
    }

    const nextErrors = validate();
    setErrors(nextErrors);

    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    setIsSaving(true);

    const payload: Record<string, unknown> = {
      title: form.title.trim(),
      productId: form.productId || null,
      imageUrl: form.imageUrl.trim() || null,
      mobileImageUrl: form.mobileImageUrl.trim() || null,
      sortOrder: Number(form.sortOrder),
      isActive: form.isActive,
      startAt: toIso(form.startAt),
      endAt: toIso(form.endAt),
    };

    /*
     * `discountPercent` faqat aksiyada bor. Bo'sh qoldirilsa 0 yuboriladi:
     * backend `new Prisma.Decimal(dto.discountPercent)` chaqiradi va `null`
     * bilan ishlamaydi, 0 esa "chegirma yo'q" degani.
     */
    if (editorKind === "promotion") {
      payload.description = form.body.trim() || null;
      payload.targetUrl = form.targetUrl.trim() || null;
      payload.ctaLabel = form.ctaLabel.trim() || null;
      payload.badge = form.badge.trim() || null;
      payload.discountPercent = form.discountPercent.trim()
        ? Number(form.discountPercent)
        : 0;
    }

    try {
      if (editingId) {
        await apiFetch(`${endpoints[editorKind]}/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        showToast(
          "Saqlandi. Saytda e’lon holati va muddatiga ko‘ra ko‘rinadi.",
          "success",
        );
      } else {
        await apiFetch(endpoints[editorKind], {
          method: "POST",
          body: JSON.stringify(payload),
        });
        showToast(
          "Yaratildi. Saytda e’lon holati va muddatiga ko‘ra ko‘rinadi.",
          "success",
        );
      }

      closeEditor();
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

  async function confirmDelete(): Promise<void> {
    if (!pendingDelete) {
      return;
    }

    setIsSaving(true);

    try {
      await apiFetch(`${endpoints[pendingDelete.kind]}/bulk`, {
        method: "DELETE",
        body: JSON.stringify({ ids: [pendingDelete.id] }),
      });
      showToast("Bazadan butunlay o'chirildi.", "success");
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
      setIsSaving(false);
    }
  }

  async function deleteSelected(): Promise<void> {
    if (tab === "sections" || !selectedIds.length) return;
    const label = tab === "hero" ? "slayd" : "aksiyani";
    if (!window.confirm(`${selectedIds.length} ta ${label}ni bazadan butunlay o'chirishni tasdiqlaysizmi?`)) return;
    setIsSaving(true);
    try {
      await apiFetch(`${endpoints[tab]}/bulk`, {
        method: "DELETE",
        body: JSON.stringify({ ids: selectedIds }),
      });
      setSelectedIds([]);
      showToast(`${selectedIds.length} ta ${label} o'chirildi.`, "success");
      load();
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "Tanlangan yozuvlarni o'chirib bo'lmadi.", "danger");
    } finally {
      setIsSaving(false);
    }
  }

  const columns: DataTableColumn<HomepageItem>[] = [
    {
      key: "title",
      header: tab === "hero" ? "Slayd" : "Sarlavha",
      primary: true,
      render: (item) => {
        const image = item.imageUrl || item.mobileImageUrl || (tab === "hero" ? item.product?.imageUrl : undefined);
        return (
          <div className="flex min-w-0 items-center gap-3">
            {image ? (
              // `next/image` tashqi manzil uchun sozlama talab qiladi va 40px
              // eskiz uchun hech narsa qo'shmaydi.
              <img
                alt=""
                className="h-10 w-10 shrink-0 rounded-mz-control border border-mz-border object-cover"
                src={productImage(image)}
              />
            ) : (
              <span className="h-10 w-10 shrink-0 rounded-mz-control border border-dashed border-mz-border-strong" />
            )}
            <div className="min-w-0">
              <p className="truncate font-semibold text-mz-text">{item.title}</p>
              <p className="truncate text-[13px] text-mz-text-muted">
                {tab === "hero" ? describeSlideArtwork(item) : bodyText(item) ?? "Qo'shimcha matn yo'q"}
              </p>
            </div>
          </div>
        );
      },
    },
    {
      key: "status",
      header: "Holat",
      render: (item) => {
        const status = publicationStatus(item);
        return <Badge tone={status.tone} withDot>{status.label}</Badge>;
      },
    },
    {
      key: "window",
      header: "Muddat",
      hideOnMobile: true,
      render: (item) =>
        item.startAt || item.endAt ? (
          <span className="text-[13px]">
            {item.startAt ? formatDateTime(item.startAt) : "Boshidan"} —{" "}
            {item.endAt ? formatDateTime(item.endAt) : "Cheksiz"}
          </span>
        ) : (
          <span className="text-[13px] text-mz-text-muted">Cheklovsiz</span>
        ),
    },
    {
      key: "sort",
      header: "Tartib",
      align: "right",
      render: (item) => String(item.sortOrder),
    },
  ];

  if (isLoading && !data) {
    return (
      <div aria-busy="true" className="grid min-w-0 gap-3">
        <span className="sr-only">Yuklanmoqda</span>
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  return (
    <div className="grid min-w-0 gap-3">
      {error ? <ErrorState message={error} onRetry={load} /> : null}

      <Card>
        <CardHeader
          actions={tab === "sections" ? null : (
            <div className="flex flex-wrap gap-2">
              {selectedIds.length ? (
                <Button onClick={() => void deleteSelected()} size="lg" variant="danger">
                  {selectedIds.length} ta o&apos;chirish
                </Button>
              ) : null}
              <Button onClick={() => openCreate(tab)} size="lg">
                {tab === "hero" ? "Yangi slayd" : "Yangi aksiya"}
              </Button>
            </div>
          )}
          description={
            tab === "hero"
              ? "Mijoz saytining yuqorisidagi galereya uchun rasm yuklang, tartibini va e’lon muddatini belgilang."
              : tab === "sections"
                ? "Har bir bo‘limda ko‘rinadigan yozuvlarni va ularning tartibini tanlang."
                : "Aksiyalar bo'limi. Faol aksiya bo'lmasa bo'lim mijoz saytida avtomatik yashiriladi."
          }
          title="Bosh sahifa kontenti"
        />

        <div className="border-b border-mz-border bg-mz-surface-sunken px-4 py-3">
          <Tabs
            active={tab}
            className="grid w-full grid-cols-3 [&>button]:min-w-0 [&>button]:justify-center [&>button]:px-1.5"
            items={tabs}
            label="Bosh sahifa bo'limlari"
            onChange={(key) => {
              setTab(key as HomepageTab);
              setSelectedIds([]);
            }}
            panelId="homepage-panel"
          />
        </div>

        <div id="homepage-panel" role="tabpanel">
          {tab === "sections" ? (
            sectionData ? <AdminHomepageSections data={sectionData} onSaved={reloadAndWait} /> : null
          ) : <DataTable
            caption={tab === "hero" ? "Asosiy slaydlar" : "Aksiyalar"}
            columns={columns}
            emptyDescription={
              tab === "hero"
                ? "Slayd qo'shilmagan — bosh sahifada standart kontent ko'rinadi."
                : "Aksiya qo'shilmagan — mijoz saytida bu bo'lim ko'rinmaydi."
            }
            emptyIcon={tab === "hero" ? "monitor" : "megaphone"}
            emptyTitle={tab === "hero" ? "Slayd yo'q" : "Aksiya yo'q"}
            getRowKey={(item) => item.id}
            isLoading={isLoading}
            selectable
            selectedKeys={selectedIds}
            onSelectionChange={setSelectedIds}
            rowActions={(item) => (
              <>
                <RowAction
                  icon="pencil"
                  label={`${item.title} — tahrirlash`}
                  onClick={() => openEdit(tab, item)}
                />
                <RowAction
                  icon="trash"
                  label={`${item.title} — o'chirish`}
                  onClick={() =>
                    setPendingDelete({
                      id: item.id,
                      kind: tab,
                      title: item.title,
                    })
                  }
                  tone="danger"
                />
              </>
            )}
            rows={rows}
          />}
        </div>
      </Card>

      {tab === "promotion" ? <Link className="inline-flex min-h-11 items-center px-3 font-semibold text-mz-text underline underline-offset-4" href="/admin/telegram/campaigns">Telegram reklama natijalari</Link> : null}

      {/* --- Tahrirlash formasi -------------------------------------------- */}
      <Modal
        description={isPhotoEditor
          ? "Rasmlar saytdagi galereyada belgilangan muddat va tartibda ko‘rinadi."
          : "Rasm va matnni tekshiring. Saytda e’lon holati va muddatiga ko‘ra ko‘rinadi."}
        dismissOnBackdrop={false}
        footer={
          <>
            <Button disabled={editorBusy} onClick={closeEditor} variant="ghost">
              Bekor qilish
            </Button>
            {editorDirty || editorBusy ? (
              <Button
                disabled={uploading}
                form="homepage-form"
                isLoading={isSaving}
                size="lg"
                type="submit"
              >
                {uploading ? "Rasm yuklanmoqda" : "Saqlash"}
              </Button>
            ) : null}
          </>
        }
        isOpen={editorKind !== null}
        onClose={() => { if (!editorBusy) closeEditor(); }}
        title={
          editingId
            ? editorKind === "hero"
              ? "Slaydni tahrirlash"
              : "Aksiyani tahrirlash"
            : editorKind === "hero"
              ? "Yangi slayd"
              : "Yangi aksiya"
        }
      >
        <form className="grid min-w-0 gap-2.5" id="homepage-form" onSubmit={save}>
          <FormField
            {...(isPhotoEditor ? { hint: "Slaydni ro‘yxatda topish va rasmni ovozli o‘qishda ishlatiladi." } : {})}
            label={isPhotoEditor ? "Slayd nomi" : "Sarlavha"}
            required
            {...(errors.title ? { error: errors.title } : {})}
          >
            {(props) => (
              <TextInput
                {...props}
                maxLength={120}
                onChange={(event) =>
                  setForm({ ...form, title: event.target.value })
                }
                value={form.title}
              />
            )}
          </FormField>

          <CatalogPickerField
            categories={sectionData?.categories ?? []}
            clearLabel="Bog‘lanishni olish"
            disabled={editorBusy}
            items={sectionData?.products ?? []}
            label="Bog‘langan mahsulot"
            onChange={productId => setForm(current => ({ ...current, productId }))}
            value={form.productId}
          />

          {editorKind === "promotion" ? (
            <FormField label="Tavsif">
              {(props) => (
                <Textarea
                  {...props}
                  maxLength={500}
                  onChange={(event) =>
                    setForm({ ...form, body: event.target.value })
                  }
                  value={form.body}
                />
              )}
            </FormField>
          ) : null}

          <section aria-labelledby="homepage-preview-heading" className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold text-mz-text" id="homepage-preview-heading">Saqlashdan oldingi ko‘rinish</h3>
              <div aria-label="Qurilma" className="grid w-full grid-cols-2 gap-1 sm:w-auto" role="group">
                {artworkSlots.map(({ field, label }) => (
                  <Button
                    aria-pressed={previewSlot === field}
                    size="lg"
                    variant={previewSlot === field ? "secondary" : "ghost"}
                    key={field}
                    onClick={() => setPreviewSlot(field)}
                    type="button"
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>
            <p className="text-sm text-mz-text-muted">Rasm va matndagi o‘zgarishlar shu yerda darhol ko‘rinadi; mijoz saytiga hali yuborilmaydi.</p>
            <HomepagePreview
              device={previewSlot === "imageUrl" ? "desktop" : "mobile"}
              form={form}
              item={editingItem}
              productImageUrl={selectedProduct?.imageUrl ?? (form.productId === editingItem?.productId ? editingItem?.product?.imageUrl : null)}
              kind={editorKind ?? "hero"}
            />
          </section>

          <fieldset className="grid gap-3">
            <legend className="mb-1 font-semibold text-mz-text">{isPhotoEditor ? "Slayd rasmlari" : "Banner rasmlari"}</legend>
            <p className="text-[13px] text-mz-text-muted">
              {isPhotoEditor
                ? "Bitta rasm ikkala qurilmada ham ishlaydi. Galereyadagi eskiz uchun 4:5 nisbatda rasm tayyorlang."
                : "Bitta rasm ham ikkala qurilmada ishlaydi. Muhim obyektni markazda saqlang. Sarlavha va chegirmani forma maydonlariga yozing."}
            </p>
            {errors.artwork ? <p className="text-sm font-medium text-mz-danger" role="alert">{errors.artwork}</p> : null}
            {artworkSlots.map(({ field, label, promotionProfile, photoProfile }) => (
              <div className="grid min-w-0 gap-2 rounded-mz-card border border-mz-border p-2" key={field}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-[13px] font-semibold text-mz-text">{label} rasmi</h4>
                  {form[field] ? (
                    <Button
                      aria-label={label + " rasmini olib tashlash"}
                      disabled={uploads[field] || isSaving}
                      onClick={() => setForm((current) => ({ ...current, [field]: "" }))}
                      size="sm"
                      variant="ghost"
                    >
                      Rasmni olib tashlash
                    </Button>
                  ) : null}
                </div>
                <ImageDropzone
                  disabled={isSaving}
                  folder="homepage"
                  imageProfile={isPhotoEditor ? photoProfile : promotionProfile}
                  onUploaded={(url) => {
                    setForm((current) => ({ ...current, [field]: url }));
                    setPreviewSlot(field);
                  }}
                  onUploadStateChange={(busy) => setUploads((current) => ({ ...current, [field]: busy }))}
                  showPreview={false}
                  value={form[field].trim() ? productImage(form[field].trim()) : ""}
                />
                <FormField label={label + " rasmi manzili"} {...(errors[field] ? { error: errors[field] } : {})}>
                  {(props) => (
                    <TextInput
                      {...props}
                      disabled={uploads[field] || isSaving}
                      maxLength={2048}
                      onChange={(event) => setForm((current) => ({ ...current, [field]: event.target.value }))}
                      placeholder="/homepage/banner.webp"
                      value={form[field]}
                    />
                  )}
                </FormField>
              </div>
            ))}
          </fieldset>

          {editorKind === "promotion" ? (
            <FormField
              hint="Masalan /product/… yoki /menu. Bo‘sh qoldirilsa bog‘langan mahsulot, kategoriya yoki menyu ochiladi."
              label="Havola manzili"
              {...(errors.targetUrl ? { error: errors.targetUrl } : {})}
            >
              {(props) => (
                <TextInput
                  {...props}
                  onChange={(event) =>
                    setForm({ ...form, targetUrl: event.target.value })
                  }
                  value={form.targetUrl}
                />
              )}
            </FormField>
          ) : null}

          <div className={isPhotoEditor ? "" : "grid gap-3 sm:grid-cols-3"}>
            {editorKind === "promotion" ? (
              <>
                <FormField label="Tugma matni">
                  {(props) => (
                    <TextInput
                      {...props}
                      maxLength={40}
                      onChange={(event) =>
                        setForm({ ...form, ctaLabel: event.target.value })
                      }
                      value={form.ctaLabel}
                    />
                  )}
                </FormField>
                <FormField hint="Masalan: Yangi, -20%" label="Belgi">
                  {(props) => (
                    <TextInput
                      {...props}
                      maxLength={40}
                      onChange={(event) =>
                        setForm({ ...form, badge: event.target.value })
                      }
                      value={form.badge}
                    />
                  )}
                </FormField>
              </>
            ) : null}
            <FormField
              hint="Kichik raqam oldinda turadi"
              label="Tartib raqami"
              {...(errors.sortOrder ? { error: errors.sortOrder } : {})}
            >
              {(props) => (
                <TextInput
                  {...props}
                  min={0}
                  onChange={(event) =>
                    setForm({ ...form, sortOrder: event.target.value })
                  }
                  type="number"
                  value={form.sortOrder}
                />
              )}
            </FormField>
          </div>

          {editorKind === "promotion" ? (
            <FormField
              hint="Saytdagi aksiya belgisida ko‘rinadi. Mahsulot yoki buyurtma narxini o‘zgartirish alohida sozlanadi."
              label="Chegirma foizi"
              {...(errors.discountPercent
                ? { error: errors.discountPercent }
                : {})}
            >
              {(props) => (
                <TextInput
                  {...props}
                  max={100}
                  min={0}
                  step={0.01}
                  onChange={(event) =>
                    setForm({ ...form, discountPercent: event.target.value })
                  }
                  type="number"
                  value={form.discountPercent}
                />
              )}
            </FormField>
          ) : null}

          {/*
            Muddat oynasi. Vaqt SIZNING mintaqangizda kiritiladi va serverga
            to'liq ISO ko'rinishida yuboriladi.
          */}
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField
              hint="Bo'sh — darhol boshlanadi"
              label="Boshlanish vaqti"
            >
              {(props) => (
                <TextInput
                  {...props}
                  onChange={(event) =>
                    setForm({ ...form, startAt: event.target.value })
                  }
                  type="datetime-local"
                  value={form.startAt}
                />
              )}
            </FormField>
            <FormField
              hint="Bo'sh — muddatsiz"
              label="Tugash vaqti"
              {...(errors.endAt ? { error: errors.endAt } : {})}
            >
              {(props) => (
                <TextInput
                  {...props}
                  onChange={(event) =>
                    setForm({ ...form, endAt: event.target.value })
                  }
                  type="datetime-local"
                  value={form.endAt}
                />
              )}
            </FormField>
          </div>

          <Checkbox
            boxed
            checked={form.isActive}
            description="O'chirilsa yozuv saqlanadi, lekin mijoz saytida ko'rinmaydi"
            label="E’lon faol"
            onChange={(checked) => setForm({ ...form, isActive: checked })}
          />
        </form>
      </Modal>

      {/* --- O'chirishni tasdiqlash ---------------------------------------- */}
      <Modal
        description="Yozuv bazadan butunlay o‘chiriladi. Vaqtincha yashirish uchun faollikni o‘chiring."
        footer={
          <>
            <Button onClick={() => setPendingDelete(null)} variant="ghost">
              Bekor qilish
            </Button>
            <Button
              isLoading={isSaving}
              data-form-error-trigger onClick={() => void confirmDelete()}
              size="lg"
              variant="danger"
            >
              O&apos;chirish
            </Button>
          </>
        }
        isOpen={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        title="O'chirishni tasdiqlang"
      >
        <p className="text-sm text-mz-text">
          <span className="font-semibold">{pendingDelete?.title}</span>{" "}
          o&apos;chiriladi va mijoz saytida ko‘rinmaydi.
        </p>
      </Modal>
    </div>
  );
}


function validHomepageAddress(value: string): boolean {
  if (/^\/(?![/\\])/.test(value)) return true;
  try {
    return ["https:", "http:"].includes(new URL(value).protocol) && /^https?:\/\//i.test(value);
  } catch {
    return false;
  }
}

function describeSlideArtwork(item: HomepageItem): string {
  if (item.imageUrl && item.mobileImageUrl) return "Kompyuter va telefon rasmlari";
  if (item.imageUrl || item.mobileImageUrl) return "Bitta rasm, ikkala qurilma uchun";
  if (item.product?.imageUrl) return "Mahsulot rasmi";
  return "Rasm qo‘shilmagan";
}

function publicationStatus(item: HomepageItem) {
  const now = Date.now();
  if (!item.isActive) return { tone: "neutral", label: "Faol emas" } as const;
  if (item.startAt && Date.parse(item.startAt) > now) return { tone: "info", label: "Rejalashtirilgan" } as const;
  if (item.endAt && Date.parse(item.endAt) < now) return { tone: "neutral", label: "Muddati tugagan" } as const;
  return { tone: "success", label: "E’londa" } as const;
}

function HomepagePreview({ device, form, item, kind, productImageUrl }: {
  device: "desktop" | "mobile";
  form: FormState;
  item: HomepageItem | undefined;
  productImageUrl?: string | null | undefined;
  kind: EntityKind;
}) {
  const mobile = device === "mobile";
  const selected = (mobile ? form.mobileImageUrl : form.imageUrl).trim();
  const other = (mobile ? form.imageUrl : form.mobileImageUrl).trim();
  const source = selected || other || productImageUrl || (kind === "promotion" ? item?.category?.imageUrl : undefined);
  const deviceLabel = mobile ? "Telefon ko‘rinishi" : "Kompyuter ko‘rinishi";
  const fallbackNote = !selected && source
    ? <p className="mt-1 text-xs text-mz-text-muted">{other ? "Bu qurilmada ikkinchi rasm ko‘rsatiladi." : "Alohida rasm yo‘q. Sayt bog‘langan rasmni ishlatadi."}</p>
    : null;

  if (kind === "hero") {
    return (
      <div className="grid min-w-0 justify-items-start gap-1">
        <p className="text-xs font-semibold text-mz-text-muted">{deviceLabel} · galereya eskizi</p>
        <div
          aria-label={deviceLabel}
          className={"aspect-[4/5] w-full overflow-hidden rounded-[18px] border border-mz-border bg-mz-surface-sunken " + (mobile ? "max-w-[168px]" : "max-w-[212px]")}
          data-homepage-preview={device}
          role="img"
        >
          {source ? (
            <img alt={form.title.trim() || "Slayd rasmi"} className="h-full w-full object-cover" src={productImage(source)} />
          ) : (
            <div className="grid h-full place-items-center px-3 text-center text-sm text-mz-text-muted">Rasm yuklang</div>
          )}
        </div>
        {fallbackNote}
      </div>
    );
  }

  const percent = Number(form.discountPercent);
  const badge = form.badge.trim() || (percent > 0 && percent <= 100 ? percent + "% chegirma" : "");
  const action = form.ctaLabel.trim() || "Ko‘rish";

  return (
    <div className={mobile ? "mx-auto w-full max-w-[18rem]" : "min-w-0"}>
      <p className="mb-1 text-xs font-semibold text-mz-text-muted">{deviceLabel} · aksiya kartasi</p>
      <div
        aria-label={deviceLabel}
        className={
          "grid overflow-hidden rounded-xl border border-mz-border bg-mz-surface text-mz-text " +
          (mobile ? "grid-cols-1" : source ? "grid-cols-[minmax(0,1.22fr)_minmax(0,1fr)] items-center" : "grid-cols-1")
        }
        data-homepage-preview={device}
      >
        <div className="min-w-0 space-y-2 p-3 [overflow-wrap:anywhere]">
          {badge ? <p className="w-fit rounded bg-[#ffd83d] px-2 py-1 text-xs font-bold text-[#07373a]">{badge}</p> : null}
          <p className={(mobile ? "text-base" : "text-lg") + " font-bold leading-tight"}>{form.title.trim() || "Sarlavha"}</p>
          {form.body.trim() ? <p className="line-clamp-3 text-xs text-mz-text-muted">{form.body.trim()}</p> : null}
          <span className="inline-block text-xs font-bold text-mz-accent">{action}</span>
        </div>
        {source ? (
          <div className={(mobile ? "row-start-1 aspect-video" : "aspect-square") + " relative w-full overflow-hidden bg-[#174e50]"}>
            <img alt="" className="h-full w-full object-cover" src={productImage(source)} />
          </div>
        ) : null}
      </div>
      {fallbackNote}
    </div>
  );
}
