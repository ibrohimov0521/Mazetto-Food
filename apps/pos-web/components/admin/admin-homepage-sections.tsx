"use client";

import { useState } from "react";
import { apiFetch, SessionExpiredError } from "../../lib/api";
import { Button } from "../admin-ui/button";
import { Select } from "../admin-ui/form";
import { useToast } from "../admin-ui/toast";

const sectionLabels = {
  categories: "Kategoriyalar karuseli",
  recommended: "Tavsiya qilamiz",
  popular: "Ko‘p buyurtma qilinadi",
  combos: "Foydali setlar",
} as const;

type Section = keyof typeof sectionLabels;
export type HomepageSectionsData = {
  sections: Partial<Record<Section, string[]>>;
  categories: { id: string; name: string }[];
  products: { id: string; name: string; imageUrl: string | null }[];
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
  const [choice, setChoice] = useState("");
  const [saving, setSaving] = useState(false);
  const stored = data.sections[section] ?? null;
  const draft = drafts[section];
  const ids = draft === undefined ? stored : draft;
  const catalog = section === "categories" ? data.categories : data.products;
  const byId = new Map(catalog.map((item) => [item.id, item.name]));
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
    <div className="grid gap-4 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1 text-sm font-semibold">
          <label htmlFor="homepage-section-name">Bo‘lim</label>
          <Select
            id="homepage-section-name"
            disabled={saving}
            value={section}
            onChange={(event) => {
              setSection(event.target.value as Section);
              setChoice("");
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
              setChoice("");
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
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid min-w-0 flex-1 gap-1 text-sm font-semibold">
              <label htmlFor="homepage-section-item">
                {section === "categories" ? "Kategoriya" : "Mahsulot"}
              </label>
              <Select
                id="homepage-section-item"
                disabled={saving || ids.length >= 100}
                value={choice}
                onChange={(event) => setChoice(event.target.value)}
              >
                <option value="">Tanlang</option>
                {options.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </div>
            <Button
              disabled={saving || !choice || ids.length >= 100}
              onClick={() => {
                edit([...ids, choice]);
                setChoice("");
              }}
              variant="secondary"
            >
              Qo‘shish
            </Button>
          </div>
          {ids.length ? (
            <ol className="divide-y divide-mz-border rounded-mz-control border border-mz-border">
              {ids.map((id, index) => {
                const label = byId.get(id) ?? "Katalogda mavjud emas";
                return (
                  <li
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                    key={id}
                  >
                    <span className="min-w-0 break-words text-sm font-medium">
                      {index + 1}. {label}
                    </span>
                    <div className="flex gap-1">
                      <Button
                        aria-label={label + " — yuqoriga"}
                        disabled={saving || index === 0}
                        onClick={() => move(index, -1)}
                        variant="secondary"
                      >
                        ↑
                      </Button>
                      <Button
                        aria-label={label + " — pastga"}
                        disabled={saving || index === ids.length - 1}
                        onClick={() => move(index, 1)}
                        variant="secondary"
                      >
                        ↓
                      </Button>
                      <Button
                        aria-label={label + " — ro‘yxatdan olish"}
                        disabled={saving}
                        onClick={() =>
                          edit(ids.filter((_, position) => position !== index))
                        }
                        variant="ghost"
                      >
                        Olib tashlash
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
      {dirty ? (
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            disabled={saving}
            onClick={() => edit(stored)}
            variant="ghost"
          >
            Bekor qilish
          </Button>
          <Button disabled={saving} onClick={() => void save()}>
            {saving ? "Saqlanmoqda…" : "Saqlash"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
