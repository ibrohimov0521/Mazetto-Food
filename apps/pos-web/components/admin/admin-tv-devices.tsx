"use client";

import { useId, useState, type FormEvent } from "react";
import { apiFetch, SessionExpiredError } from "../../lib/api";
import { hasPermission } from "../../lib/auth";
import { useApiResource } from "../../lib/use-api-resource";
import { AdminPageHeader } from "../admin-shell/admin-page-header";
import { useAuth } from "../auth/auth-provider";
import {
  Badge, Button, ButtonLink, Card, CardBody, CardHeader, ErrorState,
  FormField, Icon, Modal, Select, Skeleton, TextInput, Toggle, useToast,
} from "../admin-ui";

const endpoint = "/tv-devices/admin";
const sourceLabels = { POS: "Kassa", WEB: "Web sayt", TELEGRAM: "Telegram" } as const;
const typeLabels = { DINE_IN: "Zal", TAKEAWAY: "Olib ketish", DELIVERY: "Yetkazib berish" } as const;
type Source = keyof typeof sourceLabels;
type OrderType = keyof typeof typeLabels;
const sources = Object.keys(sourceLabels) as Source[];
const orderTypes = Object.keys(typeLabels) as OrderType[];

type TvDevice = {
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  soundEnabled: boolean;
  displaySources: Source[];
  displayTypes: OrderType[];
  announceTypes: OrderType[];
  lastSeenAt: string | null;
};

type Branch = { id: string; name: string; code: string; isActive?: boolean };

type TvDraft = Pick<TvDevice, "name" | "branchId" | "soundEnabled" | "displaySources" | "displayTypes" | "announceTypes"> & { code: string };
const emptyDraft: TvDraft = {
  name: "", branchId: "", code: "", soundEnabled: true,
  displaySources: ["WEB", "POS"], displayTypes: ["DINE_IN", "TAKEAWAY"], announceTypes: ["DINE_IN", "TAKEAWAY"],
};
function toggleValue<T>(items: T[], item: T, enabled: boolean): T[] {
  return enabled ? [...new Set([...items, item])] : items.filter((current) => current !== item);
}

type TvDialog = { kind: "add" } | { kind: "edit" | "revoke"; device: TvDevice };

function configuredApkUrl(): string | null {
  const href = process.env.NEXT_PUBLIC_MAZETTO_TV_APK_URL;
  if (!href) return null;
  if (/^\/(?![/\\])[^\\\s?#]+\.apk$/i.test(href)) return href;
  try {
    const url = new URL(href);
    // Existing deployments may still have the previous first-party URL set as a build argument.
    if (url.href === "https://media.mazettofood.uz/tv.apk") {
      return "https://media.mazettofood.uz/tv5.apk";
    }
    return url.protocol === "https:" && !url.username && !url.password && url.pathname.endsWith(".apk") ? url.href : null;
  } catch {
    return null;
  }
}

const downloadUrl = configuredApkUrl();

function localizedError(caught: unknown, fallback: string): string {
  return caught instanceof Error ? caught.message : fallback;
}

export function AdminTvDevices() {
  const { user } = useAuth();
  const canManage = hasPermission(user, "DEVICE_MANAGE");
  const branches = useApiResource<Branch[]>(
    () => canManage ? apiFetch<Branch[]>("/branches") : Promise.resolve([]),
    [canManage],
    "Filiallarni yuklab bo'lmadi.",
  );
  const resource = useApiResource(
    () => apiFetch<{ devices: TvDevice[] }>(endpoint, { cache: "no-store" }),
    [],
    "Televizorlarni yuklab bo‘lmadi.",
  );
  const { showToast } = useToast();
  const formId = useId();
  const [dialog, setDialog] = useState<TvDialog | null>(null);
  const [draft, setDraft] = useState<TvDraft>(emptyDraft);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const activeBranches = (branches.data ?? []).filter((branch) => branch.isActive !== false);
  const activeBranchSet = new Set(activeBranches.map((branch) => branch.id));
  const valid = activeBranchSet.has(draft.branchId)
    && (dialog?.kind === "add" ? /^[0-9]{6}$/.test(draft.code) : draft.name.trim().length > 0);

  function open(next: TvDialog): void {
    setError("");
    setDraft(next.kind === "add"
      ? emptyDraft
      : {
          ...emptyDraft, name: next.device.name, branchId: next.device.branchId, soundEnabled: next.device.soundEnabled,
          displaySources: next.device.displaySources ?? emptyDraft.displaySources,
          displayTypes: next.device.displayTypes ?? emptyDraft.displayTypes,
          announceTypes: next.device.announceTypes ?? emptyDraft.announceTypes,
        });
    setDialog(next);
  }

  async function submit(event?: FormEvent<HTMLFormElement>): Promise<void> {
    event?.preventDefault();
    if (!canManage || saving || !dialog || (dialog.kind !== "revoke" && !valid)) return;
    setSaving(true);
    setError("");
    try {
      const branchName = activeBranches.find((branch) => branch.id === draft.branchId)?.name;
      const fallbackName = branchName ? `Televizor · ${branchName}`.slice(0, 80) : "Televizor";
      const fields = { name: draft.name.trim() || fallbackName, branchId: draft.branchId, soundEnabled: draft.soundEnabled };
      const path = dialog.kind === "add" ? endpoint : `${endpoint}/${encodeURIComponent(dialog.device.id)}`;
      if (dialog.kind === "revoke") {
        await apiFetch(path, { method: "DELETE" });
      } else {
        await apiFetch(path, {
          method: dialog.kind === "add" ? "POST" : "PATCH",
          body: JSON.stringify(dialog.kind === "add" ? { ...fields, code: draft.code } : {
            ...fields, displaySources: draft.displaySources, displayTypes: draft.displayTypes,
            announceTypes: draft.announceTypes,
          }),
        });
      }
      showToast(
        dialog.kind === "add" ? "Televizor filialga ulandi." :
          dialog.kind === "edit" ? "Televizor sozlamalari saqlandi." : "Televizor filialdan uzildi.",
        "success",
      );
      setDialog(null);
      resource.reload();
    } catch (caught) {
      if (!(caught instanceof SessionExpiredError)) setError(localizedError(caught, "O‘zgarishni saqlab bo‘lmadi."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
    <AdminPageHeader breadcrumbs={[{ label: "Televizorlar" }]} title="Televizorlar" />
    <Card>
      <CardHeader
        title="Mazetto TV"
        description="Filialdagi buyurtma raqamlarini ko‘rsatadigan Android TV ekranlari. Alohida TV ilovasi o‘rnatilsa, uni yangi kod bilan ulang."
        actions={
          <div className="flex flex-wrap gap-2">
            {downloadUrl ? <ButtonLink href={downloadUrl} variant="ghost">TV APK yuklash</ButtonLink> : null}
            {canManage ? <Button onClick={() => open({ kind: "add" })}><Icon className="h-4 w-4" name="plus" />Televizor qo‘shish</Button> : null}
          </div>
        }
      />
      <CardBody className="space-y-3">
        {resource.error ? <ErrorState message={resource.error} onRetry={resource.reload} /> : null}
        {!resource.data && resource.isLoading ? <Skeleton className="h-14 w-full" /> : null}
        {resource.data?.devices.length === 0 ? <p className="text-sm text-mz-text-muted">Hali televizor ulanmagan.</p> : null}
        {resource.data?.devices.length ? (
          <ul className="divide-y divide-mz-border">
            {resource.data.devices.map((device) => (
              <li className="flex flex-wrap items-center justify-between gap-2 py-2" key={device.id}>
                <div className="min-w-0 break-words">
                  <p className="text-sm font-semibold text-mz-text">{device.name}</p>
                  <p className="text-xs text-mz-text-muted">{device.branchName}</p>
                  <p className="text-xs text-mz-text-muted">
                    {device.lastSeenAt ? `Oxirgi ulanish: ${new Date(device.lastSeenAt).toLocaleString("uz-UZ")}` : "TV javobi kutilmoqda"}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={device.soundEnabled ? "success" : "neutral"}>
                    {device.soundEnabled ? "Ovoz yoqilgan" : "Ovoz o‘chirilgan"}
                  </Badge>
                  {canManage ? <>
                    <Button onClick={() => open({ kind: "edit", device })} variant="ghost" aria-label={`${device.name}: Sozlash`}>Sozlash</Button>
                    <Button onClick={() => open({ kind: "revoke", device })} variant="ghost" aria-label={`${device.name}: Uzish`}>Uzish</Button>
                  </> : null}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </CardBody>

      <Modal
        title={dialog?.kind === "revoke" ? "Televizorni uzish" : dialog?.kind === "edit" ? `${dialog.device.name}: sozlamalar` : "Televizor qo‘shish"}
        isOpen={dialog !== null}
        dismissOnBackdrop={dialog?.kind === "revoke"}
        onClose={() => { if (!saving) setDialog(null); }}
        footer={<>
          <Button onClick={() => setDialog(null)} variant="ghost" disabled={saving}>Bekor qilish</Button>
          {dialog?.kind === "revoke"
            ? <Button data-form-error-trigger onClick={() => void submit()} isLoading={saving} variant="danger">Televizorni uzish</Button>
            : <Button type="submit" form={formId} isLoading={saving} disabled={!valid}>{dialog?.kind === "edit" ? "Saqlash" : "Ulash"}</Button>}
        </>}
      >
        {dialog?.kind === "revoke" ? (
          <p className="text-sm text-mz-text-muted">{dialog.device.name} buyurtmalarni ko‘rsatmaydi. Qayta ulash uchun TVdagi yangi kodni kiriting.</p>
        ) : (
          <form className="grid gap-3" id={formId} onSubmit={(event) => void submit(event)}>
            {dialog?.kind === "add" ? (
              <p className="text-sm text-mz-text-muted">
                Mazetto TV ilovasini televizorda oching. Ekranda chiqqan 6 xonali kodni kiriting.
              </p>
            ) : draft.branchId !== dialog?.device.branchId ? (
              <p className="text-sm text-mz-text-muted">
                Filial o‘zgarsa, televizor tanlangan filial buyurtmalarini ko‘rsata boshlaydi.
              </p>
            ) : null}
            {branches.error ? <ErrorState message={branches.error} onRetry={branches.reload} /> : null}
            {!branches.isLoading && !branches.error && !activeBranches.length
              ? <p className="text-sm text-mz-text-muted">Ulash uchun faol filial kerak.</p>
              : null}
            <FormField label="Filial" required>
              {(props) => <Select {...props} disabled={saving || branches.isLoading}
                value={draft.branchId} onChange={(event) => setDraft({ ...draft, branchId: event.target.value })}>
                <option value="">Filialni tanlang</option>
                {activeBranches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
              </Select>}
            </FormField>
            {dialog?.kind === "add" ? (
              <FormField label="6 xonali kod" required>
                {(props) => <TextInput {...props} autoComplete="off" inputMode="numeric" maxLength={6} pattern="[0-9]{6}"
                  disabled={saving} value={draft.code}
                  className="max-w-40 font-mono tracking-widest"
                  onChange={(event) => setDraft({ ...draft, code: event.target.value.replace(/[^0-9]/g, "").slice(0, 6) })} />}
              </FormField>
            ) : null}
            <FormField label="Televizor nomi" required={dialog?.kind === "edit"}>
              {(props) => <TextInput {...props} disabled={saving} maxLength={80} value={draft.name}
                placeholder="Masalan, zal ekrani"
                onChange={(event) => setDraft({ ...draft, name: event.target.value })} />}
            </FormField>
            <Toggle checked={draft.soundEnabled} disabled={saving} label="Buyurtma tayyor bo‘lganda ovoz" onChange={(soundEnabled) => setDraft({ ...draft, soundEnabled })} />
            {dialog?.kind === "edit" ? (
              <div className="grid gap-3">
                <fieldset disabled={saving} className="rounded-md border border-mz-border px-3 py-2">
                  <legend className="px-1 text-sm font-semibold">Buyurtma manbalari</legend>
                  <div className="flex flex-wrap gap-x-4">
                    {sources.map((source) => (
                      <TvOption key={source} label={sourceLabels[source]} checked={draft.displaySources.includes(source)}
                        onChange={(checked) => setDraft((previous) => ({ ...previous, displaySources: toggleValue(previous.displaySources, source, checked) }))} />
                    ))}
                  </div>
                </fieldset>
                <fieldset disabled={saving} className="rounded-md border border-mz-border px-3 py-2">
                  <legend className="px-1 text-sm font-semibold">Ekranda ko‘rsatish</legend>
                  <div className="flex flex-wrap gap-x-4">
                    {orderTypes.map((type) => (
                      <TvOption key={type} label={typeLabels[type]} checked={draft.displayTypes.includes(type)}
                        onChange={(checked) => setDraft((previous) => ({
                          ...previous, displayTypes: toggleValue(previous.displayTypes, type, checked),
                          announceTypes: checked ? previous.announceTypes : toggleValue(previous.announceTypes, type, false),
                        }))} />
                    ))}
                  </div>
                  {!draft.displaySources.length || !draft.displayTypes.length ? (
                    <p className="text-xs text-mz-text-muted">Bu tanlovda ekranda buyurtma ko‘rinmaydi.</p>
                  ) : null}
                </fieldset>
                <fieldset disabled={saving || !draft.soundEnabled} className="rounded-md border border-mz-border px-3 py-2">
                  <legend className="px-1 text-sm font-semibold">Ovozda aytish</legend>
                  <div className="flex flex-wrap gap-x-4">
                    {orderTypes.map((type) => (
                      <TvOption key={type} label={typeLabels[type]} disabled={!draft.displayTypes.includes(type)}
                        checked={draft.displayTypes.includes(type) && draft.announceTypes.includes(type)}
                        onChange={(checked) => setDraft((previous) => ({ ...previous, announceTypes: toggleValue(previous.announceTypes, type, checked) }))} />
                    ))}
                  </div>
                  <p className="text-xs text-mz-text-muted">Faqat ekranda ko‘rinadigan va ovoz uchun tanlangan buyurtmalar aytiladi.</p>
                  {draft.soundEnabled && draft.displayTypes.some((type) => !draft.announceTypes.includes(type)) ? (
                    <p className="text-xs text-mz-text-muted">Tanlab ovoz berish uchun yangilangan Mazetto TV ilovasi kerak.</p>
                  ) : null}
                </fieldset>
              </div>
            ) : null}
          </form>
        )}
        {error ? <p role="alert" className="mt-3 text-sm text-mz-danger">{error}</p> : null}
      </Modal>
    </Card>
    </>
  );
}

function TvOption({ label, checked, disabled, onChange }: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-10 items-center gap-2 text-sm has-[:disabled]:opacity-50">
      <input className="size-4 accent-current" type="checkbox" checked={checked}
        disabled={disabled} onChange={(event) => onChange(event.currentTarget.checked)} />
      {label}
    </label>
  );
}
