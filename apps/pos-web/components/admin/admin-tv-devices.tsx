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
const settingsEndpoint = `${endpoint}/settings`;

type TvDevice = {
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  soundEnabled: boolean;
  lastSeenAt: string | null;
};

type Branch = { id: string; name: string; code: string; isActive?: boolean };

type TvDraft = { name: string; branchId: string; code: string; soundEnabled: boolean };
const emptyDraft: TvDraft = { name: "", branchId: "", code: "", soundEnabled: true };

type TvDialog = { kind: "add" } | { kind: "edit" | "revoke"; device: TvDevice };

function configuredApkUrl(): string | null {
  const href = process.env.NEXT_PUBLIC_MAZETTO_TV_APK_URL;
  if (!href) return null;
  if (/^\/(?![/\\])[^\\\s?#]+\.apk$/i.test(href)) return href;
  try {
    const url = new URL(href);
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
      : { ...emptyDraft, name: next.device.name, branchId: next.device.branchId, soundEnabled: next.device.soundEnabled });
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
          body: JSON.stringify(dialog.kind === "add" ? { ...fields, code: draft.code } : fields),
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
        description="Filialdagi buyurtma raqamlarini ko‘rsatadigan Android TV ekranlari."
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
        title={dialog?.kind === "revoke" ? "Televizorni uzish" : dialog?.kind === "edit" ? "Televizor sozlamalari" : "Televizor qo‘shish"}
        isOpen={dialog !== null}
        onClose={() => { if (!saving) setDialog(null); }}
        footer={<>
          <Button onClick={() => setDialog(null)} variant="ghost" disabled={saving}>Bekor qilish</Button>
          {dialog?.kind === "revoke"
            ? <Button onClick={() => void submit()} isLoading={saving} variant="danger">Televizorni uzish</Button>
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
          </form>
        )}
        {error ? <p role="alert" className="mt-3 text-sm text-mz-danger">{error}</p> : null}
      </Modal>
    </Card>
    </>
  );
}

type ChannelSettings = { telegram: boolean; web: boolean; pos: boolean };
const channelLabels = { telegram: "Telegram buyurtmalari", web: "Web sayt buyurtmalari", pos: "Kassa buyurtmalari" } as const;

export function TvChannelSettings() {
  const resource = useApiResource(
    () => apiFetch<ChannelSettings>(settingsEndpoint, { cache: "no-store" }),
    [],
    "Mazetto TV sozlamalarini yuklab bo‘lmadi.",
  );
  const [saving, setSaving] = useState(false);
  const [localSettings, setLocalSettings] = useState<ChannelSettings | null>(null);
  const { showToast } = useToast();
  const values = localSettings ?? resource.data;

  async function change(key: keyof ChannelSettings, value: boolean): Promise<void> {
    if (saving) return;
    setSaving(true);
    try {
      // Only send the changed source; do not overwrite somebody else's other toggles.
      setLocalSettings(await apiFetch<ChannelSettings>(settingsEndpoint, {
        method: "PATCH",
        body: JSON.stringify({ [key]: value }),
      }));
      showToast("Mazetto TV sozlamasi saqlandi.", "success");
    } catch (caught) {
      if (!(caught instanceof SessionExpiredError)) showToast(localizedError(caught, "Sozlama saqlanmadi."), "danger");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader title="Mazetto TV buyurtma manbalari"
        description="Bu tanlov faqat filial televizorlaridagi navbatga ta’sir qiladi. Kassa va oshxona ish panellari o‘zgarmaydi." />
      <CardBody className="flex flex-wrap gap-4">
        {resource.error ? <ErrorState message={resource.error} onRetry={resource.reload} /> : null}
        {!values && resource.isLoading ? <Skeleton className="h-10 w-full" /> : null}
        {values ? (Object.keys(channelLabels) as (keyof ChannelSettings)[]).map((key) => (
          <Toggle key={key} checked={values[key]} disabled={saving} label={channelLabels[key]} onChange={(value) => void change(key, value)} />
        )) : null}
      </CardBody>
    </Card>
  );
}
