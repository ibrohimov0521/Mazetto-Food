"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { CatalogCategoryIcon, type CatalogMiniCategory } from "@mazetto/ui";
import { Check, ChevronRight, Search, X } from "lucide-react";
import { formatMoney } from "../../lib/order-display";
import { Button } from "../admin-ui/button";
import { TextInput } from "../admin-ui/form";
import { CatalogProductImage } from "../catalog-product-image";

export type PickerCategory = {
  id: string;
  name: string;
  code?: string;
  miniCategories?: CatalogMiniCategory[];
};

export type PickerItem = {
  id: string;
  name: string;
  code?: string;
  categoryId?: string;
  miniCategoryId?: string | null;
  imageUrl?: string | null;
  sellingPrice?: string | number;
};

type Props = {
  title: string;
  items: readonly PickerItem[];
  categories?: readonly PickerCategory[];
  categoryCards?: boolean;
  initialId?: string;
  maxSelection?: number;
  onClose: () => void;
  onApply: (ids: string[]) => void;
};

const pageSize = 36;
const alphabet = new Intl.Collator("uz", { numeric: true, sensitivity: "base" });

export function CatalogPicker({
  title, items, categories = [], categoryCards = false, initialId,
  maxSelection, onClose, onApply,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [miniId, setMiniId] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [chosen, setChosen] = useState(() =>
    initialId && items.some((item) => item.id === initialId) ? [initialId] : [],
  );
  const multi = maxSelection !== undefined;
  const categoryNames = useMemo(() => new Map(categories.map(item => [item.id, item.name])), [categories]);
  const miniCategories = categories.find(item => item.id === categoryId)?.miniCategories;
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("uz");
    return items.filter((item) =>
      (!categoryId || item.categoryId === categoryId) &&
      (!miniId || item.miniCategoryId === miniId) &&
      (!needle || [item.name, item.code].some(value => value?.toLocaleLowerCase("uz").includes(needle))),
    ).sort((a, b) => alphabet.compare(a.name, b.name) || alphabet.compare(a.code ?? "", b.code ?? ""));
  }, [categoryId, items, miniId, query]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector("input")?.focus();
    return () => dialog.close();
  }, []);

  function resetResults() {
    setLimit(pageSize);
    resultRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }

  function select(id: string) {
    setChosen(current => {
      if (!multi) return [id];
      if (current.includes(id)) return current.filter(value => value !== id);
      return current.length < maxSelection ? [...current, id] : current;
    });
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={labelId}
      className="fixed inset-0 m-auto max-h-none w-[calc(100%-1rem)] max-w-5xl overflow-hidden rounded-mz-card border border-mz-border bg-mz-surface p-0 text-mz-text shadow-mz-overlay backdrop:bg-mz-teal-950/65"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onKeyDown={event => {
        if (event.key === "Escape" || event.key === "Tab") event.stopPropagation();
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
      }}
    >
      <div className="flex h-[min(92dvh,48rem)] flex-col">
        <div className="flex items-center justify-between gap-2 border-b border-mz-border px-2.5 py-2 sm:px-4">
          <h2 className="text-lg font-semibold" id={labelId}>{title}</h2>
          <button className="grid size-11 shrink-0 place-items-center rounded-mz-control border border-mz-border bg-mz-surface" type="button" onClick={onClose} aria-label="Yopish">
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        <div className="grid gap-1.5 border-b border-mz-border px-2.5 py-2 sm:px-4">
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mz-text-muted" size={18} />
            <TextInput
              aria-label={categoryCards ? "Kategoriya qidirish" : "Mahsulot qidirish"}
              className="min-h-11 pl-10 pr-12"
              onChange={event => { setQuery(event.target.value); resetResults(); }}
              placeholder={categoryCards ? "Kategoriya nomi" : "Mahsulot nomi yoki kodi"}
              type="search"
              value={query}
            />
          </div>

          {categories.length > 0 ? (
            <div aria-label="Mahsulot kategoriyalari" className="mz-thin-scrollbar flex gap-2 overflow-x-auto p-1" role="group">
              <FilterChip pressed={!categoryId} onClick={() => { setCategoryId(""); setMiniId(""); resetResults(); }}>
                Barchasi
              </FilterChip>
              {categories.map(category => (
                <FilterChip key={category.id} pressed={categoryId === category.id} onClick={() => { setCategoryId(category.id); setMiniId(""); resetResults(); }}>
                  <CatalogCategoryIcon code={category.code} className="size-4 shrink-0" />
                  {category.name}
                </FilterChip>
              ))}
            </div>
          ) : null}
          {miniCategories?.length ? (
            <div aria-label="Mini kategoriyalar" className="mz-thin-scrollbar flex gap-2 overflow-x-auto p-1" role="group">
              <FilterChip pressed={!miniId} onClick={() => { setMiniId(""); resetResults(); }}>Barchasi</FilterChip>
              {miniCategories.map(category => (
                <FilterChip key={category.id} pressed={miniId === category.id} onClick={() => { setMiniId(category.id); resetResults(); }}>
                  <CatalogCategoryIcon code={category.icon} className="size-4 shrink-0" />
                  {category.name}
                </FilterChip>
              ))}
            </div>
          ) : null}
        </div>

        <div className="mz-thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain bg-mz-surface-sunken p-2.5 sm:px-4" ref={resultRef}>
          <p aria-live="polite" className="mb-3 text-sm text-mz-text-muted">
            {filtered.length} ta {categoryCards ? "kategoriya" : "mahsulot"}
          </p>
          {filtered.length === 0 ? (
            <p className="rounded-mz-card border border-mz-border bg-mz-surface p-5 text-sm">
              {categoryCards ? "Kategoriya topilmadi" : "Mahsulot topilmadi"}. Qidiruvni yoki filtrni o‘zgartiring.
            </p>
          ) : (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {filtered.slice(0, limit).map(item => {
                const selected = chosen.includes(item.id);
                const category = item.categoryId ? categoryNames.get(item.categoryId) : null;
                return (
                  <li className="min-w-0" key={item.id}>
                    <button
                      aria-pressed={selected}
                      className="group flex h-full w-full flex-col overflow-hidden rounded-mz-card border border-mz-border bg-mz-surface text-start transition-colors hover:border-mz-accent-strong disabled:cursor-not-allowed disabled:opacity-65 aria-pressed:border-mz-accent-strong aria-pressed:ring-1 aria-pressed:ring-mz-accent-strong"
                      data-catalog-tile="true"
                      disabled={multi && !selected && chosen.length >= maxSelection}
                      onClick={() => select(item.id)}
                      type="button"
                    >
                      <span className="relative grid aspect-[2/1] w-full place-items-center sm:aspect-[3/2] overflow-hidden border-b border-mz-border bg-mz-surface-sunken [&_img]:h-full [&_img]:w-full [&_img]:object-contain">
                        {categoryCards && !item.imageUrl
                          ? <CatalogCategoryIcon code={item.code} className="size-12" />
                          : <CatalogProductImage src={item.imageUrl} />}
                        {selected ? (
                          <span className="absolute right-2 top-2 grid size-7 place-items-center rounded-mz-control bg-mz-accent-strong text-white">
                            <Check aria-hidden="true" size={16} />
                          </span>
                        ) : null}
                      </span>
                      <span className="grid w-full min-w-0 gap-1 p-2.5">
                        <span className="line-clamp-2 break-words text-sm font-semibold leading-snug" title={item.name}>{item.name}</span>
                        {category ? <span className="text-xs text-mz-text-muted">{category}</span> : null}
                        {!categoryCards && item.code ? (
                          <span className="truncate text-xs text-mz-text-muted" title={item.code}>{item.code}</span>
                        ) : null}
                        {item.sellingPrice != null ? (
                          <span className="text-sm font-semibold tabular-nums text-mz-accent-strong">{formatMoney(item.sellingPrice)}</span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {filtered.length > limit ? (
            <Button className="mx-auto mt-4 flex" onClick={() => setLimit(current => current + pageSize)} variant="ghost">
              Yana ko‘rsatish
            </Button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-mz-border px-2.5 py-2 sm:px-4">
          <span aria-live="polite" className="min-w-0 break-words text-sm font-medium text-mz-text-muted">
            {multi ? chosen.length + " ta tanlandi" : items.find(item => item.id === chosen[0])?.name ?? "Hali tanlanmagan"}
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <Button onClick={onClose} size="lg" variant="ghost">Bekor qilish</Button>
            <Button disabled={!chosen.length} onClick={() => onApply(chosen)} size="lg">
              {multi ? "Qo‘shish" : "Tanlash"}
            </Button>
          </div>
        </div>
      </div>
    </dialog>
  );
}

function FilterChip({ pressed, onClick, children }: {
  pressed: boolean; onClick: () => void; children: React.ReactNode;
}) {
  return (
    <Button aria-pressed={pressed} className="shrink-0 whitespace-nowrap" onClick={onClick} variant={pressed ? "secondary" : "ghost"}>
      {children}
    </Button>
  );
}

export function CatalogPickerField({
  label = "Mahsulot", value, items, categories, disabled, onChange, clearLabel,
}: {
  label?: string;
  value: string;
  items: readonly PickerItem[];
  categories?: readonly PickerCategory[];
  disabled?: boolean;
  onChange: (id: string) => void;
  clearLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const labelId = useId();
  const item = items.find(candidate => candidate.id === value);
  return (
    <div className="grid min-w-0 gap-1.5">
      <span className="text-sm font-semibold text-mz-text" id={labelId}>{label}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-2" aria-labelledby={labelId} role="group">
        <Button
          aria-haspopup="dialog"
          className="min-w-0 flex-1 justify-between text-start"
          disabled={disabled || !items.length}
          onClick={() => setOpen(true)}
          size="lg"
          variant="ghost"
        >
          <span className="min-w-0 break-words">{item?.name ?? (value ? "Avval bog‘langan mahsulot" : "Mahsulot tanlash")}</span>
          <ChevronRight aria-hidden="true" className="shrink-0" size={16} />
        </Button>
        {value && clearLabel ? (
          <Button disabled={disabled} onClick={() => onChange("")} size="lg" variant="ghost">{clearLabel}</Button>
        ) : null}
      </div>
      {open ? (
        <CatalogPicker
          {...(categories ? { categories } : {})}
          initialId={value}
          items={items}
          onApply={ids => { if (ids[0]) onChange(ids[0]); setOpen(false); }}
          onClose={() => setOpen(false)}
          title={label + " tanlash"}
        />
      ) : null}
    </div>
  );
}
