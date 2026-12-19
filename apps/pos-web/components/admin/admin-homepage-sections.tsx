"use client";

import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useState } from "react";
import { FloatingFormActions } from "../admin-ui/floating-form-actions";
import { productImage } from "../../lib/media";
import { apiFetch, SessionExpiredError } from "../../lib/api";
import { Button } from "../admin-ui/button";
import { Select } from "../admin-ui/form";
import { useToast } from "../admin-ui/toast";
import { CatalogPicker, type PickerCategory, type PickerItem } from "./catalog-picker";

const sectionLabels = {
  categories: "Kategoriyalar karuseli",
  recommended: "Tavsiya qilamiz",
  popular: "Ko‘p buyurtma qilinadi",
  combos: "Foydali setlar",
} as const;

type Section = keyof typeof sectionLabels;
export type HomepageSectionsData = {
  sections: Partial<Record<Section, string[]>>;
  categories: (PickerCategory & PickerItem)[];
  products: PickerItem[];
};

export function AdminHomepageSections({
  data,
  onSaved,
}: {
  data: HomepageSectionsData;
  onSaved: () => Promise<boolean>;
}) {
  const { showToast } = useToast();
  const [section, setSection] = useState<Section>("recommended");
  const [drafts, setDrafts] = useState<
    Partial<Record<Section, string[] | null>>
  >({});
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewMode, setPreviewMode] = useState<"phone" | "desktop" | null>(null);
  const stored = data.sections[section] ?? null;
  const draft = drafts[section];
  const ids = draft === undefined ? stored : draft;
  const catalog = section === "categories" ? data.categories : data.products;
  const byId = new Map(catalog.map((item) => [item.id, item]));
  const options = catalog.filter((item) => !ids?.includes(item.id));
  const dirty = JSON.stringify(ids) !== JSON.stringify(stored);

  function edit(next: string[] | null) {
    setDrafts((current) => ({ ...current, [section]: next }));
  }

  function move(index: number, direction: -1 | 1) {
    if (!ids) return;
    const target = index + direction;
    const next = [...ids];
    const item = next[index];
    const neighbor = next[target];
    if (!item || !neighbor) return;
    next[index] = neighbor;
    next[target] = item;
    edit(next);
  }

  async function save() {
    setSaving(true);
    try {
      await apiFetch("/homepage/sections/" + section, {
        method: "PATCH",
        body: JSON.stringify({ ids }),
      });
      if (await onSaved()) {
        setDrafts((current) => {
          const next = { ...current };
          delete next[section];
          return next;
        });
      }
      showToast("Bo‘lim saqlandi.", "success");
    } catch (error) {
      if (!(error instanceof SessionExpiredError)) {
        showToast(
          error instanceof Error ? error.message : "Bo‘lim saqlanmadi.",
          "danger",
        );
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-3 p-2.5 md:p-3">
      <div className="grid min-w-0 grid-cols-2 gap-2">
        <div className="grid gap-1 text-sm font-semibold">
          <label htmlFor="homepage-section-name">Bo‘lim</label>
          <Select
            id="homepage-section-name"
            disabled={saving}
            value={section}
            onChange={(event) => {
              setSection(event.target.value as Section);
            }}
          >
            {Object.entries(sectionLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid gap-1 text-sm font-semibold">
          <label htmlFor="homepage-section-mode">Ro‘yxat turi</label>
          <Select
            id="homepage-section-mode"
            disabled={saving}
            value={ids === null ? "auto" : "manual"}
            onChange={(event) => {
              edit(event.target.value === "auto" ? null : (stored ?? []));
            }}
          >
            <option value="auto">Avtomatik</option>
            <option value="manual">Qo‘lda tanlash</option>
          </Select>
        </div>
      </div>
      {ids === null ? (
        <p className="text-sm text-mz-text-muted">
          Sayt bu bo‘limni katalogdan avtomatik to‘ldiradi.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-mz-text-muted">{ids.length} ta tanlangan</span>
            <Button
              aria-haspopup="dialog"
              disabled={saving || !options.length || ids.length >= 100}
              onClick={() => setPickerOpen(true)}
              size="lg"
              variant="secondary"
            >
              <Plus aria-hidden="true" size={16} />
              {section === "categories" ? "Kategoriya qo‘shish" : "Mahsulot qo‘shish"}
            </Button>
          </div>
          {pickerOpen ? (
            <CatalogPicker
              categories={section === "categories" ? [] : data.categories}
              categoryCards={section === "categories"}
              items={options}
              maxSelection={100 - ids.length}
              onApply={selected => {
                edit([...ids, ...selected]);
                setPickerOpen(false);
              }}
              onClose={() => setPickerOpen(false)}
              title={section === "categories" ? "Kategoriyalarni tanlash" : "Mahsulotlarni tanlash"}
            />
          ) : null}
          {ids.length ? (
            <ol className="divide-y divide-mz-border rounded-mz-control border border-mz-border">
              {ids.map((id, index) => {
                const label = byId.get(id)?.name ?? "Katalogda mavjud emas";
                return (
                  <li
                    className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 py-2"
                    key={id}
                  >
                    <span className="min-w-0 break-words text-sm font-medium">
                      <span className="mr-2 tabular-nums text-mz-text-muted">{index + 1}.</span>{label}
                    </span>
                    <div className="flex gap-1.5">
                      <Button
                        aria-label={label + " — yuqoriga"}
                        disabled={saving || index === 0}
                        onClick={() => move(index, -1)}
                        className="size-10 p-0"
                        variant="ghost"
                      >
                        <ArrowUp aria-hidden="true" size={16} />
                      </Button>
                      <Button
                        aria-label={label + " — pastga"}
                        disabled={saving || index === ids.length - 1}
                        onClick={() => move(index, 1)}
                        className="size-10 p-0"
                        variant="ghost"
                      >
                        <ArrowDown aria-hidden="true" size={16} />
                      </Button>
                      <Button
                        aria-label={label + " — ro‘yxatdan olish"}
                        disabled={saving}
                        onClick={() =>
                          edit(ids.filter((_, position) => position !== index))
                        }
                        className="size-10 p-0"
                        variant="ghost"
                      >
                        <X aria-hidden="true" size={16} />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="text-sm text-mz-text-muted">
              Ro‘yxat bo‘sh saqlansa, bo‘lim saytda yashiriladi.
            </p>
          )}
        </>
      )}
      {ids && ids.length > 0 ? (
        <section aria-labelledby="homepage-order-preview-title" className="grid min-w-0 gap-2 border-t border-mz-border pt-3">
          <h3 className="text-sm font-semibold text-mz-text" id="homepage-order-preview-title">Saytdagi tartibni oldindan ko‘rish</h3>
          <div aria-label="Qurilma" className="flex flex-wrap gap-2" role="group">
            <Button aria-pressed={previewMode === "phone"} onClick={() => setPreviewMode(previewMode === "phone" ? null : "phone")} variant={previewMode === "phone" ? "secondary" : "ghost"}>Telefon</Button>
            <Button aria-pressed={previewMode === "desktop"} onClick={() => setPreviewMode(previewMode === "desktop" ? null : "desktop")} variant={previewMode === "desktop" ? "secondary" : "ghost"}>Kompyuter</Button>
          </div>
          {previewMode ? (
            <>
              <ol aria-label={previewMode === "phone" ? "Telefondagi tartib" : "Kompyuterdagi tartib"}
                className={"grid min-w-0 gap-2 rounded-mz-card bg-mz-surface-sunken p-2 " + (previewMode === "phone" ? "max-w-xs grid-cols-2" : "grid-cols-3")}>
                {ids.slice(0, 6).map((id, index) => {
                  const item = byId.get(id);
                  return (
                    <li className="min-w-0 overflow-hidden rounded-mz-control border border-mz-border bg-mz-surface" key={id}>
                      {item?.imageUrl ? (
                        <img alt="" className="aspect-video w-full object-cover" loading="lazy" src={productImage(item.imageUrl)} />
                      ) : null}
                      <p className="break-words px-2 py-1.5 text-xs font-semibold text-mz-text">{index + 1}. {item?.name ?? "Katalogda mavjud emas"}</p>
                    </li>
                  );
                })}
              </ol>
              {ids.length > 6 ? <p className="text-xs text-mz-text-muted">Ko‘rinishda birinchi 6 ta ko‘rsatilgan.</p> : null}
            </>
          ) : null}
        </section>
      ) : null}
      {dirty ? (
        <FloatingFormActions busy={saving}>
          <Button
            disabled={saving}
            onClick={() => edit(stored)}
            variant="ghost"
          >
            Bekor qilish
          </Button>
          <Button disabled={saving} data-form-error-trigger onClick={() => void save()}>
            {saving ? "Saqlanmoqda…" : "Saqlash"}
          </Button>
        </FloatingFormActions>
      ) : null}
    </div>
  );
}
