"use client";

import { MaskedPhoneInput } from "@mazetto/ui/phone-input";
import { canonicalUzPhone } from "@mazetto/ui/phone-mask";

import { needsBranch, sameRoles, snapshotStaffForm, staffCapabilities, staffRoleConflict, toggleRole, type StaffFormState } from "./admin-staff-form";

import { SearchInput } from "../ui/search-input";

import { DirectoryDisclosure } from "./directory-disclosure";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, SessionExpiredError } from "../../lib/api";
import { useAdminResultId } from "../../lib/use-admin-result-id";
import { useApiResource } from "../../lib/use-api-resource";
import { canSwitchBranch } from "../../lib/admin-nav";
import {
  isSuperAdminStaff,
  resolveStaffActionBlock,
} from "../../lib/staff-guards";
import { useSavedListState } from "../../lib/use-saved-list-state";
import { useAuth } from "../auth/auth-provider";
import { Badge as UiBadge } from "../admin-ui/badge";
import { Button, ButtonLink, GuardedButton } from "../admin-ui/button";
import { Card, CardHeader } from "../admin-ui/card";
import { DataTable, RowAction, type DataTableColumn } from "../admin-ui/data-table";
import { ErrorState, Skeleton, SkeletonRows } from "../admin-ui/feedback";
import { Icon } from "../admin-ui/icon";
import { hasPermission } from "../../lib/auth";
import { isStaffEmail } from "../../lib/staff-password-login.mjs";
import {
  employeeStatusLabel,
  roleCodeLabel,
  shiftTypeLabel,
} from "./people-branch-labels";
import {
  Checkbox,
  CheckboxGroup,
  FilterBar,
  focusFirstInvalidField,
  FormField,
  Select,
  TextInput,
} from "../admin-ui/form";
import { Pagination } from "../admin-ui/pagination";
import { StaffQuickEdit } from "./staff-quick-edit";
import { Modal } from "../admin-ui/modal";
import { useToast } from "../admin-ui/toast";
import { FloatingFormActions } from "../admin-ui/floating-form-actions";

/*
 * MAHALLIY PRIMITIVLAR O'CHIRILDI.
 *
 * Bu fayl o'zining `Field`, `Check`, `Select` va `Notice` komponentlarini
 * saqlardi va ularning o'lchamlari `admin-ui` dan boshqacha edi: `py-2`
 * `TextInput` yonida `py-3` mahalliy `select` turardi, checkbox esa 16px
 * edi. Endi hammasi `admin-ui/form` dan keladi.
 */

type Role = {
  id: string;
  code: string;
  name: string;
  isBranchScoped?: boolean;
  staffCapabilities?: { management: boolean; operational: boolean };
};

type Branch = {
  id: string;
  code: string;
  name: string;
  address?: string | null;
};

type Staff = {
  id: string;
  email?: string | null;
  phone?: string | null;
  telegramUserId?: string | null;
  displayName?: string | null;
  isActive: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
  updatedAt?: string;
  employee?: {
    id: string;
    branchId: string;
    employeeCode: string;
    telegramUserId?: string | null;
    status: string;
    hiredAt?: string | null;
    terminatedAt?: string | null;
    branch?: Branch | null;
  } | null;
  roles: Role[];
  directoryBranch?: Branch | null;
};

/*
 * Xodimning ochiq smenasi = uning KASSASI.
 *
 * BIZNES QOIDASI: bitta xodimda filialda BITTA ochiq smena bo'ladi va u
 * barcha vazifalari (kassir, kuryer, ofitsiant) uchun umumiy kassa
 * hisoblanadi. Backend buni `findFirst({ employeeId, status: OPEN })` bilan
 * ta'minlaydi — smena turi ikkinchi kassa ochish huquqini bermaydi.
 *
 * Bu ma'lumot xodim kartasida FAQAT KO'RISH uchun: smena kassa ekranidan
 * ochiladi va yopiladi, xodim tahrirlagichidan emas.
 */
type OpenShift = {
  id: string;
  shiftNumber: number;
  type: string;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  salesTotal?: string | number;
  cashTotal?: string | number;
  branch?: { id: string; name: string } | null;
};

const formatter = new Intl.DateTimeFormat("uz-UZ", {
  dateStyle: "medium",
  timeStyle: "short",
});

export function AdminStaffPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const result = useAdminResultId("staffId");
  const [query, setQuery] = useSavedListState<string>("staff.query", "", undefined, "memory");
  const [search, setSearch] = useSavedListState<string>("staff.search", "", undefined, "memory");
  const [status, setStatus] = useSavedListState<string>("staff.status", "ALL");
  const [branchFilter, setBranchFilter] = useSavedListState<string>("staff.branchFilter", "ALL");
  const [roleFilter, setRoleFilter] = useSavedListState<string>("staff.roleFilter", "");
  const [offset, setOffset] = useSavedListState<number>("staff.offset", 0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const canDeleteStaff = hasPermission(user, "STAFF_DELETE");
  const canEditStaff = hasPermission(user, "STAFF_UPDATE");
  const [quickStaff,setQuickStaff]=useState<{id:string;name:string;updatedAt:string}[]|null>(null);
  const [deletePlan,setDeletePlan]=useState<{ids:string[];versions:Record<string,string>}|null>(null);
  const [deleting,setDeleting]=useState(false);
  const canFilterByBranch = canSwitchBranch(user);
  const pageSize = 50;
  const normalizedQuery = query.trim();
  const waitingForSearch = normalizedQuery !== search;

  useEffect(() => {
    if (!waitingForSearch) return;
    const timeout = window.setTimeout(() => {
      setOffset(0);
      setSelectedIds([]);
      setSearch(normalizedQuery);
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [normalizedQuery, waitingForSearch, setOffset, setSearch]);

  const params = result.id ? new URLSearchParams({ staffId: result.id, limit: "1" }) : new URLSearchParams({ limit: String(pageSize), offset: String(offset) });
  if (!result.id) {
    if (search) params.set("search", search);
    if (status !== "ALL") params.set("status", status);
    if (roleFilter) params.set("roleCode", roleFilter);
    if (canFilterByBranch && branchFilter !== "ALL") {
      if (branchFilter === "GLOBAL") params.set("scope", "BRANCHLESS");
      else params.set("branchId", branchFilter);
    }
  }
  const listUrl = "/staff/directory?" + params;
  const { data, isLoading, error, reload: load } = useApiResource(
    async (signal) => ({
      url: listUrl,
      ...(await apiFetch<{ items: Staff[]; hasMore: boolean }>(listUrl, {signal})),
    }),
    [listUrl],
    "Xodimlar ro'yxatini yuklab bo'lmadi.",
  );
  const { data: options, error: optionsError, reload: retryOptions } = useApiResource(
    () => apiFetch<{ branches: Branch[]; roles: Role[] }>("/staff/directory/options"),
    [user?.id, user?.branchId, canFilterByBranch],
    "Filtrlar ro‘yxatini yuklab bo‘lmadi.",
  );
  const pending = isLoading || waitingForSearch || Boolean(data && !error && data.url !== listUrl);
  const staff = pending || error ? [] : (data?.items ?? []);
  const branchOptions = options?.branches ?? [];
  const roleOptions = options?.roles ?? [];

  function changePage(nextOffset: number) {
    setSelectedIds([]);
    setOffset(nextOffset);
  }

  const columns: DataTableColumn<Staff>[] = [
    {
      key: "staff",
      header: "Xodim",
      primary: true,
      render: (item) => (
        <div className="min-w-0">
          <div className="flex min-w-0 items-center justify-between gap-2 md:block">
            <p className="min-w-0 truncate font-semibold text-mz-text">
              {item.displayName ?? item.email ?? item.phone ?? "Xodim"}
            </p>
            <span className="shrink-0 md:hidden">
              <UiBadge tone={item.isActive ? "success" : "danger"} withDot>
                {item.isActive ? "Faol" : "Bloklangan"}
              </UiBadge>
            </span>
          </div>
          <p className="truncate text-xs text-mz-text-muted md:hidden">
            {(item.directoryBranch ?? item.employee?.branch)?.name ?? "Global"}
            {" · "}
            {item.roles[0] ? roleCodeLabel(item.roles[0].code) : "Rolsiz"}
            {item.roles.length > 1 ? ` +${item.roles.length - 1}` : ""}
          </p>
          <p className="hidden truncate text-[13px] text-mz-text-muted md:block">
            {[item.email, item.phone].filter(Boolean).join(" · ") ||
              "Login kiritilmagan"}
          </p>
        </div>
      ),
    },
    {
      key: "roles",
      header: "Rollar",
      hideOnMobile: true,
      render: (item) => (
        /*
         * Lavozim nomi, KOD EMAS. Ilgari bu yerda `SUPER_ADMIN`,
         * `BRANCH_MANAGER` kabi xom enum'lar chip bo'lib turardi.
         * Bitta login bir nechta rolni tashishi mumkin — shuning uchun
         * hammasi ko'rsatiladi, birinchisi emas.
         */
        <div className="flex flex-wrap justify-end gap-1 md:justify-start">
          {item.roles.length === 0 ? (
            <UiBadge tone="danger">Rol biriktirilmagan</UiBadge>
          ) : (
            item.roles.map((role) => (
              <UiBadge
                key={role.id}
                tone={role.code === "SUPER_ADMIN" ? "warning" : "info"}
              >
                {roleCodeLabel(role.code)}
              </UiBadge>
            ))
          )}
        </div>
      ),
    },
    {
      key: "branch",
      header: "Filial va kassa",
      hideOnMobile: true,
      render: (item) => (
        <div className="min-w-0">
          <p className="truncate text-mz-text">
            {(item.directoryBranch ?? item.employee?.branch)?.name ?? "Global (filialsiz)"}
          </p>
          {item.employee ? (
            <p className="truncate text-[13px] text-mz-text-muted">
              Kassa kodi: {item.employee.employeeCode} ·{" "}
              {employeeStatusLabel(item.employee.status)}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      key: "status",
      header: "Holat",
      hideOnMobile: true,
      render: (item) => (
        <UiBadge tone={item.isActive ? "success" : "danger"} withDot>
          {item.isActive ? "Faol" : "Bloklangan"}
        </UiBadge>
      ),
    },
    {
      key: "created",
      header: "Yaratilgan",
      hideOnMobile: true,
      render: (item) => (
        <span className="text-[13px] text-mz-text-muted">
          {formatDate(item.createdAt)}
        </span>
      ),
    },
  ];

  const visibleSelection = staff.filter((item) => item.id !== user?.id && selectedIds.includes(item.id)).map((item) => item.id);
  const hasFilters =
    Boolean(normalizedQuery || result.id) || status !== "ALL" || branchFilter !== "ALL" || Boolean(roleFilter);

  async function deleteSelectedStaff(): Promise<void> {
    if (!deletePlan?.ids.length || deleting || !canDeleteStaff) return;
    setDeleting(true);
    try {
      const {ids,versions}=deletePlan;
      await apiFetch("/staff/bulk", { method:"DELETE", body:JSON.stringify({ids,expectedVersions:versions}) });
      setSelectedIds([]);setDeletePlan(null);
      showToast(ids.length+" ta xodim o‘chirildi.","success");load();
    }catch(caught){showToast(caught instanceof Error?caught.message:"Xodimlarni o‘chirib bo‘lmadi.","danger");}
    finally{setDeleting(false);}
  }

  if (isLoading && !data) {
    return (
      <div aria-busy="true" className="grid gap-5">
        <span className="sr-only">Yuklanmoqda</span>
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  return (
    <div className="grid gap-5">
      {error ? <ErrorState message={error} onRetry={load} /> : null}
      {optionsError ? <ErrorState message={optionsError} onRetry={retryOptions} /> : null}

      <Card>
        <CardHeader
          actions={
            <>
              <ButtonLink href="/admin/staff/new" size="lg">
                <Icon className="h-4 w-4" name="plus" />
                Yangi xodim
              </ButtonLink>
              {visibleSelection.length ? <><span role="status">{visibleSelection.length} ta tanlandi</span><Button variant="ghost" onClick={()=>setSelectedIds([])}>Tanlovni bekor qilish</Button></>:null}
              {canEditStaff && visibleSelection.length ? <Button variant="secondary" disabled={staff.filter(item=>visibleSelection.includes(item.id)).some(item=>!item.updatedAt)} onClick={()=>setQuickStaff(staff.filter(item=>visibleSelection.includes(item.id)).map(item=>({id:item.id,name:item.displayName??"",updatedAt:item.updatedAt!})))}>Tanlanganlarni tahrirlash</Button>:null}
              {canDeleteStaff && visibleSelection.length ? (
                <Button disabled={staff.filter(item=>visibleSelection.includes(item.id)).some(item=>!item.updatedAt)} onClick={() => setDeletePlan({ids:[...visibleSelection],versions:Object.fromEntries(staff.filter(item=>visibleSelection.includes(item.id)).map(item=>[item.id,item.updatedAt!]))})} size="lg" variant="danger">
                  {visibleSelection.length} ta o'chirish
                </Button>
              ) : null}
            </>
          }
          description="Ruxsat berilgan barcha xodimlar bo‘yicha qidiruv"
          title="Xodimlar"
        />

        {result.id ? <Button variant="ghost" onClick={result.clear}>Barcha xodimlarga qaytish</Button> : null}
        <FilterBar className="mz-staff-directory-filters">
          <div className="min-w-0 flex-1">
            <SearchInput
              aria-label="Xodimlarni qidirish"
              onChange={(event) => setQuery(event.target.value)}
              onClear={() => setQuery("")}
              placeholder="Ism, telefon yoki lavozim"
              aria-description="Email va kassa kodi bilan ham qidirish mumkin."
              value={query}
            />
          </div>
          <DirectoryDisclosure
            className="rounded-mz-control border border-mz-border bg-mz-surface"
            title={status !== "ALL" || branchFilter !== "ALL" || roleFilter ? "Filtrlar · faol" : "Filtrlar"}
          >
            <div className="grid min-w-0 gap-2 sm:grid-cols-2">
              <div className="min-w-0">
                <FormField label="Holat">
                  {(props) => (
                    <Select
                      {...props}
                      onChange={(event) => { setStatus(event.target.value); changePage(0); }}
                      value={status}
                    >
                      <option value="ALL">Barcha holatlar</option>
                      <option value="ACTIVE">Faol</option>
                      <option value="BLOCKED">Bloklangan</option>
                    </Select>
                  )}
                </FormField>
              </div>
              <div className="min-w-0">
                <FormField label="Rol">
                  {(props) => (
                    <Select
                      {...props}
                      onChange={(event) => { setRoleFilter(event.target.value); changePage(0); }}
                      value={roleFilter}
                    >
                      <option value="">Barcha rollar</option>
                      {roleOptions.map((role) => (
                        <option key={role.id} value={role.code}>
                          {roleCodeLabel(role.code) === role.code ? role.name : roleCodeLabel(role.code)}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
              </div>
              {canFilterByBranch ? (
                <div className="min-w-0">
                  <FormField label="Filial">
                    {(props) => (
                      <Select
                        {...props}
                        onChange={(event) => { setBranchFilter(event.target.value); changePage(0); }}
                        value={branchFilter}
                      >
                        <option value="ALL">Barcha filiallar</option>
                        <option value="GLOBAL">Global (filialsiz)</option>
                        {branchOptions.map(({ id, name }) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </FormField>
                </div>
              ) : null}
              {hasFilters ? (
                <Button
                  onClick={() => {
                    setQuery("");
                    setSearch("");
                    setStatus("ALL");
                    setBranchFilter("ALL");
                    setRoleFilter("");
                    changePage(0);
                  }}
                  variant="ghost"
                >
                  Tozalash
                </Button>
              ) : null}
            </div>
          </DirectoryDisclosure>
        </FilterBar>

        <DataTable
          caption="Xodimlar ro'yxati"
          columns={columns}
          emptyDescription={
            hasFilters
              ? "Qidiruv yoki filtrni o'zgartirib ko'ring."
              : "Birinchi xodimni qo'shing: unga rol va filial biriktiriladi."
          }
          emptyIcon={hasFilters ? "search" : "users"}
          emptyTitle={hasFilters ? "Mos xodim topilmadi" : "Xodim yo'q"}
          getRowKey={(item) => item.id}
          isLoading={pending}
          rows={staff}
          rowActions={(item) => (
            <RowAction href={`/admin/staff/${item.id}`} icon="eye" label={`${item.displayName ?? item.email ?? "Xodim"} yozuvini ochish`} />
          )}
          selectable={canDeleteStaff || canEditStaff}
          selectedKeys={visibleSelection}
          onSelectionChange={setSelectedIds}
          selectionDisabled={(item: Staff) => item.id === user?.id}
        />
        <Pagination
          count={staff.length}
          hasMore={!pending && !error && Boolean(data?.hasMore)}
          isLoading={pending}
          noun="xodim"
          offset={offset}
          onOffsetChange={changePage}
          pageSize={pageSize}
        />
      </Card>
      {quickStaff&&canEditStaff?<StaffQuickEdit staff={quickStaff} onClose={()=>{setQuickStaff(null);load();}} onSaved={ids=>{setSelectedIds(current=>current.filter(id=>!ids.includes(id)));load();}}/>:null}
      <Modal isOpen={deletePlan!==null} title="Tanlangan xodimlarni o‘chirish" description={(deletePlan?.ids.length??0)+" ta login butunlay o‘chiriladi. Faol smena yoki tarixli xodim uchun server himoyasi o‘z kuchida qoladi."} onClose={()=>{if(!deleting)setDeletePlan(null);}} dismissOnBackdrop={false} footer={<><Button variant="ghost" disabled={deleting} onClick={()=>setDeletePlan(null)}>Bekor qilish</Button><Button variant="danger" isLoading={deleting} onClick={()=>void deleteSelectedStaff()}>Butunlay o‘chirish</Button></>}/>
    </div>
  );
}

export function AdminStaffEditor({ staffId }: { staffId?: string }) {
  const isNew = !staffId;
  const router = useRouter();
  const { user } = useAuth();
  const { showToast } = useToast();
  const canDeleteStaff = hasPermission(user, "STAFF_DELETE");
  const formRef = useRef<HTMLFormElement>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [allStaff, setAllStaff] = useState<Staff[]>([]);
  const [staff, setStaff] = useState<Staff | null>(null);
  const [passwordReset, setPasswordReset] = useState("");
  const [error, setError] = useState("");
  /*
   * YUKLANISH HOLATI.
   *
   * Ilgari yo'q edi: bo'sh forma darhol render bo'lardi va `/roles`,
   * `/branches` javobi kelmasdan ham "Saqlash" bosilishi mumkin edi —
   * rollar ro'yxati bo'sh, filial tanlanmagan holda POST ketardi.
   */
  const [isLoading, setIsLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isTerminateOpen, setIsTerminateOpen] = useState(false);
  const [isTerminating, setIsTerminating] = useState(false);
  const [terminationReason, setTerminationReason] = useState("");
  const [terminationError, setTerminationError] = useState("");
  const [isRehireOpen, setIsRehireOpen] = useState(false);
  const [isRehiring, setIsRehiring] = useState(false);
  const [rehireReason, setRehireReason] = useState("");
  const [rehireError, setRehireError] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [baseline, setBaseline] = useState("");
  const [discardHref, setDiscardHref] = useState<string | null>(null);
  /** Sessiyani o'ldiradigan o'zgarishlar ro'yxati — tasdiqlash oynasi uchun. */
  const [pendingSave, setPendingSave] = useState<string[] | null>(null);
  const [isResetOpen, setIsResetOpen] = useState(false);
  /** Xodimning ochiq smenasi (kassasi) — faqat ko'rish uchun. */
  const [openShift, setOpenShift] = useState<OpenShift | null>(null);
  const [form, setForm] = useState<StaffFormState>({
    name: "",
    email: "",
    phone: "",
    telegramUserId: "",
    password: "",
    roleCodes: [],
    branchId: "",
    isActive: true,
  });

  useEffect(() => {
    async function load() {
      setIsLoading(true);
      /*
       * `/staff` ham yuklanadi: "oxirgi faol SUPER_ADMIN" qoidasini
       * tekshirish uchun umumiy ro'yxat kerak (lib/staff-guards.ts).
       */
      const [nextRoles, nextBranches, nextAllStaff] = await Promise.all([
        apiFetch<Role[]>("/roles"),
        apiFetch<Branch[]>("/branches"),
        apiFetch<Staff[]>("/staff"),
      ]);
      setRoles(nextRoles);
      setBranches(nextBranches);
      setAllStaff(nextAllStaff);

      if (staffId) {
        const nextStaff = await apiFetch<Staff>(`/staff/${staffId}`);
        const nextForm: StaffFormState = {
          name: nextStaff.displayName ?? "",
          email: nextStaff.email ?? "",
          phone: nextStaff.phone ?? "",
          telegramUserId:
            nextStaff.telegramUserId ?? nextStaff.employee?.telegramUserId ?? "",
          password: "",
          roleCodes: nextStaff.roles.map((role) => role.code),
          branchId: nextStaff.employee?.branchId ?? "",
          isActive: nextStaff.isActive,
        };

        setStaff(nextStaff);
        setForm(nextForm);
        setBaseline(snapshotStaffForm(nextForm));
      } else {
        setForm((current) => {
          const nextForm = {
            ...current,
            branchId: nextBranches[0]?.id ?? "",
          };
          setBaseline(snapshotStaffForm(nextForm));
          return nextForm;
        });
      }
    }

    void load()
      .catch(() => setError("Forma ma'lumotlarini yuklab bo'lmadi."))
      .finally(() => setIsLoading(false));
  }, [reloadKey, staffId]);

  const isDirty = baseline !== "" && snapshotStaffForm(form) !== baseline;

  /*
   * Ochiq smenani (kassani) yuklash.
   *
   * `GET /shifts` `SHIFT_VIEW_BRANCH` talab qiladi — ADMIN rolida u yo'q,
   * shuning uchun so'rov SHARTLI: ruxsat bo'lmasa blok umuman
   * ko'rsatilmaydi (ruxsat yo'qligi sababli 403 olib, uni xato deb
   * ko'rsatish foydalanuvchini chalg'itardi).
   */
  const canViewShifts = hasPermission(user, "SHIFT_VIEW_BRANCH");
  const employeeId = staff?.employee?.id;

  useEffect(() => {
    if (!canViewShifts || !employeeId) {
      setOpenShift(null);
      return;
    }

    let isCurrent = true;

    void apiFetch<OpenShift[]>(
      `/shifts?employeeId=${employeeId}&status=OPEN&limit=1`,
    )
      .then((shifts) => {
        if (isCurrent) {
          setOpenShift(shifts[0] ?? null);
        }
      })
      .catch(() => {
        // Kassa holati qo'shimcha ma'lumot — forma baribir ishlaydi.
        if (isCurrent) {
          setOpenShift(null);
        }
      });

    return () => {
      isCurrent = false;
    };
  }, [canViewShifts, employeeId]);

  useEffect(() => {
    if (!isDirty) {
      return;
    }

    function warn(event: BeforeUnloadEvent): void {
      event.preventDefault();
      event.returnValue = "";
    }

    function confirmBack(event: Event): void {
      const { href } = (event as CustomEvent<{ href?: string }>).detail ?? {};
      if (!href || !href.startsWith("/admin/")) return;
      event.preventDefault();
      if (!isSaving) setDiscardHref(href);
    }

    window.addEventListener("beforeunload", warn);
    window.addEventListener("mazetto:admin-back", confirmBack);

    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("mazetto:admin-back", confirmBack);
    };
  }, [isDirty, isSaving]);

  /*
   * Validatsiya INLINE — xato aynan aybdor maydon yonida turadi.
   * Toast faqat SERVER javobi uchun.
   */
  function validate(): Record<string, string> {
    const next: Record<string, string> = {};

    if (!form.name.trim()) {
      next.name = "Ism familiya kiritilishi shart.";
    }

    if ((isNew || form.isActive) && !isStaffEmail(form.email)) {
      next.email = "Kirish uchun xodimning ish emailini kiriting.";
    }

    if (form.phone.trim() && !canonicalUzPhone(form.phone)) next.phone = "Telefon: +998 bilan 9 ta raqam kiriting.";

    if (isNew && (form.password.length < 8 || form.password.length > 128)) {
      next.password = "Parol 8–128 belgidan iborat bo'lishi kerak.";
    }

    if (form.roleCodes.length === 0) {
      next.roleCodes = "Kamida bitta rol tanlanishi kerak.";
    }

    const selectedRoles = roles.filter((role) => form.roleCodes.includes(role.code)).map(staffCapabilities);
    if (
      (isNew || !sameRoles(staff?.roles.map((role) => role.code) ?? [], form.roleCodes)) &&
      selectedRoles.some((role) => role.management) &&
      selectedRoles.some((role) => role.operational)
    ) {
      next.roleCodes = staffRoleConflict;
    }
    if (needsBranch(form.roleCodes, roles) && !form.branchId) {
      next.branchId = "Bu rol uchun filial tanlanishi kerak.";
    }

    return next;
  }

  /*
   * SESSIYA O'LDIRADIGAN O'ZGARISHLAR UCHUN TASDIQLASH.
   *
   * Backend rol o'zgarganda VA account bloklanganda xodimning barcha
   * refresh tokenlarini bekor qiladi (`StaffService` → `revokeSessions`).
   * Ya'ni "Saqlash" bosilishi kassirni smena o'rtasida kassadan chiqarib
   * yuborishi mumkin. Ilgari bu hech qanday savolsiz bajarilardi —
   * ogohlantirish faqat maydon tavsifida matn bo'lib turardi.
   */
  function sessionBreakingConsequences(): string[] {
    if (isNew || !staff) {
      return [];
    }

    const consequences: string[] = [];
    const currentRoles = staff.roles.map((role) => role.code);

    if (!sameRoles(currentRoles, form.roleCodes)) {
      consequences.push(
        "Rollar o'zgaradi — xodimning barcha sessiyalari bekor qilinadi va u qaytadan kirishi kerak bo'ladi.",
      );
    }

    if (staff.isActive && !form.isActive) {
      consequences.push(
        "Hisob bloklansa, xodim tizimdan darhol chiqadi va kassa smenasini davom ettira olmaydi.",
      );
    }

    const currentBranchId = staff.employee?.branchId ?? "";
    const nextBranchId = needsBranch(form.roleCodes, roles)
      ? form.branchId
      : "";

    if (currentBranchId !== nextBranchId) {
      consequences.push(
        "Filial o'zgaradi — xodimning kassa yozuvi yangi filialga ko'chiriladi va eski filial ma'lumotlari unga ko'rinmay qoladi.",
      );
    }

    return consequences;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isDirty || isSaving) return;
    setError("");

    const nextErrors = validate();
    setErrors(nextErrors);

    if (Object.keys(nextErrors).length > 0) {
      window.requestAnimationFrame(() =>
        focusFirstInvalidField(formRef.current),
      );
      return;
    }

    const consequences = sessionBreakingConsequences();

    if (consequences.length > 0) {
      setPendingSave(consequences);
      return;
    }

    void save();
  }

  async function save() {
    setIsSaving(true);

    try {
      if (isNew) {
        const created = await apiFetch<Staff>("/staff", {
          method: "POST",
          body: JSON.stringify({
            name: form.name.trim(),
            email: form.email.trim() || undefined,
            phone: canonicalUzPhone(form.phone) ?? undefined,
            telegramUserId: form.telegramUserId.trim() || undefined,
            password: form.password,
            roleCodes: form.roleCodes,
            branchId: needsBranch(form.roleCodes, roles)
              ? form.branchId
              : undefined,
            isActive: form.isActive,
          }),
        });
        setStaff(created);
        setBaseline(snapshotStaffForm(form));
        showToast("Xodim yaratildi.", "success");
        router.replace(`/admin/staff/${created.id}`);
        return;
      }

      if (!staff) {
        throw new Error("Xodim ma'lumotlari hali yuklanmagan.");
      }

      let nextStaff: Staff = staff;
      const currentRoles = staff.roles.map((role) => role.code);

      if (!sameRoles(currentRoles, form.roleCodes)) {
        nextStaff = await apiFetch<Staff>(`/staff/${staffId}/role`, {
          method: "PATCH",
          body: JSON.stringify({
            roleCodes: form.roleCodes,
            branchId: needsBranch(form.roleCodes, roles) ? form.branchId : null,
          }),
        });
      }

      nextStaff = await apiFetch<Staff>(`/staff/${staffId}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: form.name.trim(),
          ...(nextStaff.updatedAt ? {expectedUpdatedAt:nextStaff.updatedAt}:{}),
          email: form.email.trim() || null,
          phone: canonicalUzPhone(form.phone) ?? null,
          telegramUserId: form.telegramUserId.trim() || null,
          branchId: sameRoles(currentRoles, form.roleCodes)
            ? needsBranch(form.roleCodes, roles)
              ? form.branchId
              : null
            : undefined,
        }),
      });

      if (nextStaff.isActive !== form.isActive) {
        nextStaff = await apiFetch<Staff>(`/staff/${staffId}/status`, {
          method: "PATCH",
          body: JSON.stringify({ isActive: form.isActive }),
        });
      }

      setStaff(nextStaff);
      setBaseline(snapshotStaffForm(form));
      setPendingSave(null);
      showToast("Xodim ma'lumotlari saqlandi.", "success");
    } catch (saveError) {
      if (saveError instanceof SessionExpiredError) {
        return;
      }

      setPendingSave(null);
      showToast(
        saveError instanceof Error
          ? saveError.message
          : "Saqlashda xatolik yuz berdi.",
        "danger",
      );
    } finally {
      setIsSaving(false);
    }
  }

  /** Parol reseti ham barcha sessiyalarni o'ldiradi — tasdiqlashdan o'tadi. */
  function requestPasswordReset() {
    if (!staffId) {
      return;
    }

    if ((passwordReset.length < 8 || passwordReset.length > 128)) {
      setErrors((current) => ({
        ...current,
        passwordReset: "Yangi parol 8–128 belgidan iborat bo'lishi kerak.",
      }));
      window.requestAnimationFrame(() =>
        focusFirstInvalidField(formRef.current),
      );
      return;
    }

    setErrors((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([key]) => key !== "passwordReset"),
      ),
    );
    setIsResetOpen(true);
  }

  async function resetPassword() {
    if (!staffId) {
      return;
    }

    setIsResetting(true);

    try {
      await apiFetch(`/staff/${staffId}/password-reset`, {
        method: "POST",
        body: JSON.stringify({ newPassword: passwordReset }),
      });
      setPasswordReset("");
      setIsResetOpen(false);
      showToast(
        "Parol reset qilindi. Xodimning barcha sessiyalari bekor qilindi.",
        "success",
      );
    } catch (resetError) {
      if (resetError instanceof SessionExpiredError) {
        return;
      }

      setIsResetOpen(false);
      showToast(
        resetError instanceof Error
          ? resetError.message
          : "Parol reset qilinmadi.",
        "danger",
      );
    } finally {
      setIsResetting(false);
    }
  }

  async function deleteStaff() {
    if (!staffId || !staff) return;
    setIsDeleting(true);
    try {
      await apiFetch(`/staff/${staffId}`, { method: "DELETE" });
      showToast(
        "Xodim hisobi o‘chirildi. Tarixiy kassa va buyurtma yozuvlari saqlandi.",
        "success",
      );
      router.push("/admin/staff");
    } catch (caught) {
      setIsDeleteOpen(false);
      showToast(
        caught instanceof Error ? caught.message : "Hisob o‘chirilmadi.",
        "danger",
      );
    } finally {
      setIsDeleting(false);
    }
  }

  async function terminateStaff() {
    if (!staffId || !staff || terminationReason.trim().length < 3) {
      setTerminationError(
        "Ishdan bo'shatish sababini yozing (kamida 3 belgi).",
      );
      return;
    }
    setIsTerminating(true);
    setTerminationError("");
    try {
      const next = await apiFetch<Staff>(`/staff/${staffId}/terminate`, {
        method: "POST",
        body: JSON.stringify({ reason: terminationReason.trim() }),
      });
      setStaff(next);
      setForm((current) => ({ ...current, isActive: false }));
      setBaseline(snapshotStaffForm({ ...form, isActive: false }));
      setIsTerminateOpen(false);
      setTerminationReason("");
      showToast(
        "Xodim ishdan bo'shatildi, login yopildi va tarix saqlandi.",
        "success",
      );
    } catch (caught) {
      setTerminationError(
        caught instanceof Error
          ? caught.message
          : "Xodim ishdan bo'shatilmadi.",
      );
    } finally {
      setIsTerminating(false);
    }
  }

  async function rehireStaff() {
    if (!staffId || !staff || rehireReason.trim().length < 3) {
      setRehireError("Qayta ishga olish sababini yozing (kamida 3 belgi).");
      return;
    }
    setIsRehiring(true);
    setRehireError("");
    try {
      const next = await apiFetch<Staff>(`/staff/${staffId}/rehire`, {
        method: "POST",
        body: JSON.stringify({ reason: rehireReason.trim() }),
      });
      const nextForm = { ...form, isActive: true };
      setStaff(next);
      setForm(nextForm);
      setBaseline(snapshotStaffForm(nextForm));
      setIsRehireOpen(false);
      setRehireReason("");
      showToast(
        "Xodim qayta ishga olindi. Login faol, audit tarixi saqlandi.",
        "success",
      );
    } catch (caught) {
      setRehireError(
        caught instanceof Error
          ? caught.message
          : "Xodim qayta ishga olinmadi.",
      );
    } finally {
      setIsRehiring(false);
    }
  }

  /*
   * RBAC staff_security_contract — UI qatlami.
   * Haqiqiy cheklov backend'da; bu yerda foydalanuvchi sababni oldindan ko'radi.
   */
  const isTerminated = staff?.employee?.status === "TERMINATED";
  const roleChangeBlock = isTerminated
    ? "Ishdan ketgan xodim rolini o'zgartirishdan oldin uni qayta ishga oling."
    : staff
      ? resolveStaffActionBlock({
          actor: user,
          target: staff,
          action: "role",
          allStaff,
        })
      : null;
  const statusChangeBlock = isTerminated
    ? "Ishdan ketgan xodim faqat alohida qayta ishga olish amali bilan faollashtiriladi."
    : staff
      ? resolveStaffActionBlock({
          actor: user,
          target: staff,
          action: "status",
          allStaff,
        })
      : null;
  const passwordResetBlock = staff
    ? resolveStaffActionBlock({
        actor: user,
        target: staff,
        action: "password",
        allStaff,
      })
    : null;
  const isProtectedSuperAdmin = staff ? isSuperAdminStaff(staff) : false;
  const deleteBlock = !canDeleteStaff
    ? "Xodim hisobini o‘chirishga ruxsatingiz yo‘q."
    : staff?.id === user?.id
      ? "O‘z hisobingizni o‘chira olmaysiz."
      : staff &&
          isSuperAdminStaff(staff) &&
          allStaff.filter((item) => item.isActive && isSuperAdminStaff(item))
            .length <= 1
        ? "Oxirgi faol bosh administrator hisobini o‘chirib bo‘lmaydi."
        : staff?.employee && staff.employee.status !== "TERMINATED"
          ? "Tarixli xodim loginini o'chirishdan oldin uni ishdan bo'shating."
          : null;

  if (isLoading) {
    return <SkeletonRows rows={8} />;
  }

  return (
    <div className="grid gap-5" data-form-error-scope>
      {error ? (
        <ErrorState
          message={error}
          onRetry={() => {
            setError("");
            setReloadKey((current) => current + 1);
          }}
        />
      ) : null}
      <form className="space-y-5" onSubmit={handleSubmit} ref={formRef}>
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
          <section className="grid content-start gap-4 rounded-mz-card border border-mz-border bg-mz-surface p-5 shadow-mz-card">
            <FormField
              label="Ism familiya"
              required
              {...(errors.name ? { error: errors.name } : {})}
            >
              {(props) => (
                <TextInput
                  {...props}
                  required
                  value={form.name}
                  onChange={(event) =>
                    setForm({ ...form, name: event.target.value })
                  }
                />
              )}
            </FormField>
            <div className="grid gap-4 md:grid-cols-2">
              <FormField
                label="Ish emaili"
                required={isNew || form.isActive}
                {...(errors.email ? { error: errors.email } : {})}
              >
                {(props) => (
                  <TextInput
                    {...props}
                    type="email"
                    required={isNew || form.isActive}
                    value={form.email}
                    onChange={(event) =>
                      setForm({ ...form, email: event.target.value })
                    }
                  />
                )}
              </FormField>
              <FormField label="Telefon" hint="Ixtiyoriy aloqa raqami" {...(errors.phone ? {error:errors.phone}:{})}>
                {(props) => (
                  <MaskedPhoneInput {...props} value={form.phone} onValueChange={phone => setForm(previous => ({...previous,phone}))} />

                )}
              </FormField>
            </div>
            <FormField
              hint="Botga /myid yuborib raqamni oling. Faqat shu ID bilan bog'langan faol oshxona xodimi guruhdagi buyurtma tugmalarini bosishi mumkin."
              label="Telegram foydalanuvchi ID"
            >
              {(props) => (
                <TextInput
                  {...props}
                  inputMode="numeric"
                  placeholder="Masalan: 123456789"
                  value={form.telegramUserId}
                  onChange={(event) =>
                    setForm({ ...form, telegramUserId: event.target.value })
                  }
                />
              )}
            </FormField>
            {isNew ? (
              <FormField
                hint={form.password.length >= 8 && form.password.length <= 128 ? "✓ Uzunlik talabi bajarildi (8–128 belgi)." : "8–128 belgi kiriting."}
                label="Boshlang'ich parol"
                required
                {...(errors.password ? { error: errors.password } : {})}
              >
                {(props) => (
                  <TextInput
                    {...props}
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    required
                    type="password"
                    value={form.password}
                    onChange={(event) =>
                      setForm({ ...form, password: event.target.value })
                    }
                  />
                )}
              </FormField>
            ) : null}
            <div className="grid items-end gap-4 md:grid-cols-2">
              <FormField
                label="Filial"
                {...(errors.branchId ? { error: errors.branchId } : {})}
              >
                {(props) => (
                  <Select
                    {...props}
                    disabled={!needsBranch(form.roleCodes, roles)}
                    value={form.branchId}
                    onChange={(event) =>
                      setForm({ ...form, branchId: event.target.value })
                    }
                  >
                    <option value="">Global</option>
                    {branches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name} · {branch.address ?? branch.code}
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>
              <Checkbox
                boxed
                checked={form.isActive}
                disabled={Boolean(statusChangeBlock)}
                label={
                  isTerminated
                    ? "Ishdan ketgan"
                    : form.isActive
                      ? "Hisob faol"
                      : "Hisob bloklangan"
                }
                onChange={(checked) => setForm({ ...form, isActive: checked })}
                {...(statusChangeBlock
                  ? { description: statusChangeBlock }
                  : !isNew
                    ? {
                        description:
                          "Bloklansa, xodimning barcha sessiyalari bekor qilinadi.",
                      }
                    : {})}
              />
            </div>
            {/*
              `<fieldset>` + `<legend>`.

              Ilgari bu guruh `<label>` (mahalliy `Field`) ichida edi va
              ichida yana `<label>` lar turardi: yaroqsiz HTML, va tashqi
              yorliqni bosish birinchi checkbox'ni almashtirib yuborardi.
            */}
            <CheckboxGroup
              legend="Rollar"
              {...(errors.roleCodes ? { error: errors.roleCodes } : {})}
              {...(roleChangeBlock
                ? { hint: roleChangeBlock }
                : !isNew
                  ? {
                      hint: "Rol o'zgarsa, xodimning barcha sessiyalari bekor qilinadi.",
                    }
                  : {})}
            >
              <div className="grid gap-1 rounded-mz-control border border-mz-border bg-mz-surface-sunken p-2 sm:grid-cols-2 2xl:grid-cols-4">
                {roles.filter((role) => {
                  // Keep legacy selections removable; never silently modify persisted roles.
                  if (form.roleCodes.includes(role.code)) return true;
                  const candidate = staffCapabilities(role);
                  if (candidate.management && candidate.operational) return false;
                  return !roles.some((selected) => {
                    if (!form.roleCodes.includes(selected.code)) return false;
                    const current = staffCapabilities(selected);
                    return (current.management && candidate.operational) ||
                      (current.operational && candidate.management);
                  });
                }).map((role) => (
                  <Checkbox
                    checked={form.roleCodes.includes(role.code)}
                    /*
                     * Lavozim nomi, xom kod emas. Doira (filial/global)
                     * tavsifda: aynan shu narsa filial maydonining
                     * majburiyligini belgilaydi.
                     */
                    description={
                      needsBranch(role.code)
                        ? "Filial doirasida — filial biriktirilishi shart"
                        : "Global doira — barcha filiallar"
                    }
                    disabled={Boolean(roleChangeBlock)}
                    key={role.id}
                    label={roleCodeLabel(role.code)}
                    onChange={(checked) => {
                      const isLastActiveSuperAdmin =
                        role.code === "SUPER_ADMIN" &&
                        !checked &&
                        Boolean(staff?.isActive) &&
                        allStaff.filter(
                          (item) => item.isActive && isSuperAdminStaff(item),
                        ).length <= 1;
                      if (isLastActiveSuperAdmin) {
                        showToast(
                          "Tizimda kamida bitta faol SUPER_ADMIN qolishi kerak.",
                          "danger",
                        );
                        return;
                      }
                      setForm((current) =>
                        toggleRole(current, role.code, checked),
                      );
                    }}
                  />
                ))}
              </div>
              <p className="text-sm text-mz-text-muted">
                Boshqaruvdan ishchi roliga yoki aksincha o‘tish uchun avval mos kelmaydigan rolni olib tashlang.
              </p>
            </CheckboxGroup>
          </section>

          <aside className="grid content-start gap-4">
            <section className="rounded-mz-card border border-mz-border bg-mz-surface p-5 shadow-mz-card">
              <p className="text-sm font-black text-mz-text">Xavfsizlik</p>
              <p className="mt-2 text-sm leading-6 text-mz-text-muted">
                Amaldagi parolni ko‘rib bo‘lmaydi. Kerak bo‘lsa, yangi parol belgilang.
              </p>
              {isProtectedSuperAdmin ? (
                <div className="mt-3 rounded-mz-control bg-mz-warning-bg px-3 py-2">
                  <p className="text-[13px] font-bold text-mz-warning">
                    Bu bosh administrator hisobi. Uni o‘zgartirish cheklangan.
                  </p>
                </div>
              ) : null}
            </section>
            {!isNew && staff ? (
              <section className="grid gap-3 rounded-mz-card border border-mz-danger/30 bg-mz-surface p-5">
                <p className="text-sm font-black text-mz-danger">Xavfli amal</p>
                <p className="text-[13px] leading-5 text-mz-text-muted">
                  Avval xodimni ishdan bo&apos;shating. Ochiq smena yoki
                  kutilayotgan pul topshiruvi bo&apos;lsa amal bajarilmaydi.
                </p>
                {staff.employee?.status !== "TERMINATED" ? (
                  <GuardedButton
                    blockedReason={
                      staff.id === user?.id
                        ? "O'zingizni ishdan bo'shata olmaysiz."
                        : null
                    }
                    onClick={() => {
                      setTerminationError("");
                      setIsTerminateOpen(true);
                    }}
                    variant="danger"
                  >
                    Ishdan bo&apos;shatish
                  </GuardedButton>
                ) : (
                  <Button
                    onClick={() => {
                      setRehireError("");
                      setIsRehireOpen(true);
                    }}
                    variant="secondary"
                  >
                    Qayta ishga olish
                  </Button>
                )}
                <GuardedButton
                  blockedReason={deleteBlock}
                  onClick={() => setIsDeleteOpen(true)}
                  variant="danger"
                >
                  Loginni o&apos;chirish
                </GuardedButton>
              </section>
            ) : null}
            {!isNew ? (
              <section className="grid gap-3 rounded-mz-card border border-mz-border bg-mz-surface p-5 shadow-mz-card">
                <p className="text-sm font-black text-mz-text">Parol reset</p>
                <FormField
                  label="Yangi vaqtinchalik parol"
                  {...(errors.passwordReset
                    ? { error: errors.passwordReset }
                    : passwordResetBlock
                      ? { hint: passwordResetBlock }
                      : {
                          hint: (passwordReset.length >= 8 && passwordReset.length <= 128 ? "✓ Uzunlik talabi bajarildi. " : "8–128 belgi kiriting. ") + "Reset qilinsa, xodimning barcha sessiyalari bekor qilinadi.",
                        })}
                >
                  {(props) => (
                    <TextInput
                      {...props}
                      disabled={Boolean(passwordResetBlock)}
                      minLength={8}
                      maxLength={128}
                      autoComplete="new-password"
                      type="password"
                      value={passwordReset}
                      onChange={(event) => setPasswordReset(event.target.value)}
                    />
                  )}
                </FormField>
                <GuardedButton
                  blockedReason={passwordResetBlock}
                  isLoading={isResetting}
                  onClick={requestPasswordReset}
                  variant="ghost"
                >
                  Parolni reset qilish
                </GuardedButton>
              </section>
            ) : null}

            {/*
              KASSA VA SMENA — biznes qoidasini ko'rinadigan qiladi.

              Ilgari xodim kartasida kassa haqida BIR OG'IZ SO'Z YO'Q edi,
              holbuki "bitta xodim = bitta umumiy kassa" tizimning asosiy
              qoidasi. Bu blok faqat o'qish uchun: smena kassa ekranidan
              ochiladi va yopiladi.
            */}
            {!isNew && staff ? (
              <section className="grid gap-2 rounded-mz-card border border-mz-border bg-mz-surface p-5 shadow-mz-card">
                <p className="text-sm font-black text-mz-text">
                  Kassa va smena
                </p>

                {staff.employee ? (
                  <dl className="grid gap-1.5 text-[13px]">
                    <div className="flex flex-wrap justify-between gap-2">
                      <dt className="text-mz-text-muted">Xodim kodi</dt>
                      <dd className="font-semibold text-mz-text">
                        {staff.employee.employeeCode}
                      </dd>
                    </div>
                    <div className="flex flex-wrap justify-between gap-2">
                      <dt className="text-mz-text-muted">Filial</dt>
                      <dd className="text-mz-text">
                        {staff.employee.branch?.name ?? "Biriktirilmagan"}
                      </dd>
                    </div>
                    <div className="flex flex-wrap justify-between gap-2">
                      <dt className="text-mz-text-muted">Yozuv holati</dt>
                      <dd className="text-mz-text">
                        {employeeStatusLabel(staff.employee.status)}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="text-[13px] text-mz-text-muted">
                    Bu login filialga biriktirilmagan, shuning uchun unda kassa
                    yozuvi yo&apos;q. Filial doirasidagi rol berilsa kassa
                    yozuvi avtomatik yaratiladi.
                  </p>
                )}

                {canViewShifts && staff.employee ? (
                  openShift ? (
                    <div className="mt-1 grid gap-1 rounded-mz-control bg-mz-success-bg px-3 py-2">
                      <p className="text-[13px] font-bold text-mz-success">
                        Ochiq smena №{openShift.shiftNumber} ·{" "}
                        {shiftTypeLabel(openShift.type)}
                      </p>
                      <p className="text-[13px] text-mz-success">
                        {formatDate(openShift.openedAt)} dan beri
                      </p>
                    </div>
                  ) : (
                    <p className="mt-1 rounded-mz-control bg-mz-surface-sunken px-3 py-2 text-[13px] text-mz-text-muted">
                      Hozir ochiq smena yo&apos;q.
                    </p>
                  )
                ) : null}

                <p className="text-[13px] text-mz-text-muted">
                  Xodimning filialda bitta ochiq smenasi bo&apos;ladi va u
                  barcha vazifalari uchun umumiy kassa hisoblanadi. Smena kassa
                  ekranidan ochiladi — bu yerdan emas.
                </p>

                {canViewShifts ? (
                  <ButtonLink href="/admin/shifts" variant="ghost">
                    Smenalar tarixi
                  </ButtonLink>
                ) : null}
              </section>
            ) : null}
          </aside>
        </div>

        <FloatingFormActions busy={isSaving}>
          <Button
            disabled={isSaving}
            onClick={() => {
              if (isDirty) {
                setDiscardHref("/admin/staff");
                return;
              }
              router.push("/admin/staff");
            }}
            variant="ghost"
          >
            Bekor qilish
          </Button>
          {isDirty || isSaving ? (
            <Button isLoading={isSaving} type="submit">
              {isSaving ? "Saqlanmoqda" : "Saqlash"}
            </Button>
          ) : null}
        </FloatingFormActions>
      </form>

      <Modal
        description="Bu hisobga kirish darhol yopiladi. Buyurtma, kassa va audit tarixi o'chirilmaydi."
        footer={
          <>
            <Button onClick={() => setIsDeleteOpen(false)} variant="ghost">
              Bekor qilish
            </Button>
            <Button
              isLoading={isDeleting}
              onClick={() => void deleteStaff()}
              variant="danger"
            >
              O&apos;chirishni tasdiqlash
            </Button>
          </>
        }
        isOpen={isDeleteOpen}
        onClose={() => setIsDeleteOpen(false)}
        title="Hisobni o‘chirasizmi?"
      />

      <Modal
        description="Login yopiladi, sessiyalar bekor qilinadi. Buyurtma, smena, pul va audit tarixi saqlanadi."
        footer={
          <>
            <Button onClick={() => setIsTerminateOpen(false)} variant="ghost">
              Bekor qilish
            </Button>
            <Button
              isLoading={isTerminating}
              onClick={() => void terminateStaff()}
              variant="danger"
            >
              Ishdan bo&apos;shatishni tasdiqlash
            </Button>
          </>
        }
        isOpen={isTerminateOpen}
        onClose={() => setIsTerminateOpen(false)}
        title="Xodimni ishdan bo'shatasizmi?"
      >
        <FormField error={terminationError} label="Sabab" required>
          {(props) => (
            <TextInput
              {...props}
              autoFocus
              maxLength={500}
              onChange={(event) => setTerminationReason(event.target.value)}
              placeholder="Masalan: mehnat shartnomasi yakunlandi"
              value={terminationReason}
            />
          )}
        </FormField>
      </Modal>

      <Modal
        description="Xodimning eski buyurtma, smena va pul tarixi o'zgarmaydi. Login qayta faollashadi va yangi ishga kirish sanasi yoziladi."
        footer={
          <>
            <Button onClick={() => setIsRehireOpen(false)} variant="ghost">
              Bekor qilish
            </Button>
            <Button
              isLoading={isRehiring}
              onClick={() => void rehireStaff()}
              variant="secondary"
            >
              Qayta ishga olishni tasdiqlash
            </Button>
          </>
        }
        isOpen={isRehireOpen}
        onClose={() => setIsRehireOpen(false)}
        title="Xodimni qayta ishga olasizmi?"
      >
        <FormField error={rehireError} label="Sabab" required>
          {(props) => (
            <TextInput
              {...props}
              autoFocus
              maxLength={500}
              onChange={(event) => setRehireReason(event.target.value)}
              placeholder="Masalan: qayta mehnat shartnomasi tuzildi"
              value={rehireReason}
            />
          )}
        </FormField>
      </Modal>

      <Modal
        description="Kiritilgan o'zgarishlar saqlanmaydi."
        footer={
          <>
            <Button onClick={() => setDiscardHref(null)} variant="ghost">
              Tahrirlashda qolish
            </Button>
            <Button
              onClick={() => {
                if (discardHref) router.push(discardHref);
                setDiscardHref(null);
              }}
              variant="danger"
            >
              O&apos;zgarishlarni tashlab ketish
            </Button>
          </>
        }
        isOpen={discardHref !== null}
        onClose={() => setDiscardHref(null)}
        title="O'zgarishlarni bekor qilasizmi?"
      />

      {/*
        SESSIYANI O'LDIRADIGAN O'ZGARISHNI TASDIQLASH.
        Oyna aynan nima sodir bo'lishini sanab beradi — umumiy
        "davom etasizmi?" savolidan foydasi ko'proq.
      */}
      <Modal
        footer={
          <>
            <Button onClick={() => setPendingSave(null)} variant="ghost">
              Orqaga
            </Button>
            <Button
              isLoading={isSaving}
              data-form-error-trigger onClick={() => void save()}
              size="lg"
              variant="danger"
            >
              Tasdiqlayman va saqlayman
            </Button>
          </>
        }
        isOpen={pendingSave !== null}
        onClose={() => setPendingSave(null)}
        title="Bu o'zgarish xodimni tizimdan chiqaradi"
      >
        <div className="grid gap-2">
          <p className="text-sm text-mz-text">
            {staff?.displayName ?? "Xodim"} uchun quyidagilar bajariladi:
          </p>
          <ul className="grid gap-1.5">
            {(pendingSave ?? []).map((consequence) => (
              <li
                className="flex items-start gap-2 rounded-mz-control bg-mz-warning-bg px-3 py-2 text-[13px] font-medium text-mz-warning"
                key={consequence}
              >
                <Icon className="mt-0.5 h-4 w-4 shrink-0" name="alert" />
                {consequence}
              </li>
            ))}
          </ul>
          <p className="text-[13px] text-mz-text-muted">
            Agar xodimning ochiq smenasi bo&apos;lsa, uni oldin kassada yopish
            tavsiya etiladi.
          </p>
        </div>
      </Modal>

      {/* Parol reseti ham barcha sessiyalarni bekor qiladi. */}
      <Modal
        footer={
          <>
            <Button onClick={() => setIsResetOpen(false)} variant="ghost">
              Bekor qilish
            </Button>
            <Button
              isLoading={isResetting}
              onClick={() => void resetPassword()}
              size="lg"
              variant="danger"
            >
              Parolni reset qilish
            </Button>
          </>
        }
        isOpen={isResetOpen}
        onClose={() => setIsResetOpen(false)}
        title="Parolni reset qilishni tasdiqlang"
      >
        <div className="grid gap-2">
          <p className="text-sm text-mz-text">
            {staff?.displayName ?? "Xodim"} uchun yangi vaqtinchalik parol
            o&apos;rnatiladi.
          </p>
          <p className="flex items-start gap-2 rounded-mz-control bg-mz-warning-bg px-3 py-2 text-[13px] font-medium text-mz-warning">
            <Icon className="mt-0.5 h-4 w-4 shrink-0" name="alert" />
            Xodimning barcha sessiyalari bekor qilinadi — u darhol tizimdan
            chiqariladi. Yangi parolni unga o&apos;zingiz yetkazishingiz kerak:
            tizim parolni yubormaydi.
          </p>
        </div>
      </Modal>
    </div>
  );
}


function formatDate(value?: string | null): string {
  return value ? formatter.format(new Date(value)) : "Mavjud emas";
}
