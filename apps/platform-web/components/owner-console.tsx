"use client";

import { MaskedPhoneInput } from "../../../packages/ui/src/phone-input";
import { canonicalUzPhone } from "../../../packages/ui/src/phone-mask.mjs";

import { Activity, AlertTriangle, Archive, ArrowLeft, ArrowRight, ChartNoAxesColumnIncreasing, Check, ChevronDown, CircleHelp, Clipboard, Download, ExternalLink, Globe2, KeyRound, LayoutDashboard, LogOut, Menu, Plus, RefreshCw, RotateCcw, Search, Server, Settings2, ShieldCheck, SlidersHorizontal, UtensilsCrossed, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { apiRequest, logout, readSession, restoreSession, saveSession } from "../lib/api";
import type { AuthSession, GlobalSiteEvent, PlatformAuditEntry, PlatformAuditPage, PlatformDiagnostic, PlatformHealth, PlatformReports, Probe, ProvisionedAgent, Site, SiteEvent, TenantMembership, TenantRegistryEntry, TenantRoleOption } from "../lib/types";
import { TenantFeatureEditor, TenantOnboardingModal } from "./tenant-management";
import { summarizeKitchenQueue } from "../lib/monitoring-summary.mjs";

let monitoringReturn: { userId: string; id: string; query: string; filter: string; scroll: number; at: number } | null = null;
let tenantCountSnapshot: { token: string; count: number; checkedAt: number } | null = null;

function OwnerSearch({className, value, onChange, label}: {className:string; value:string; onChange:(value:string)=>void; label:string}) {
  const input=useRef<HTMLInputElement>(null);
  return <div className={className} data-mz-search=""><Search size={18} aria-hidden="true"/><input type="search" ref={input} value={value} aria-label={label} placeholder={label} autoComplete="off" enterKeyHint="search" onChange={event=>onChange(event.target.value)}/>{value && <button type="button" className="owner-search-clear" aria-label="Qidiruvni tozalash" onClick={()=>{onChange("");input.current?.focus({preventScroll:true});}}><X size={16} aria-hidden="true"/></button>}</div>;
}

type View = "overview" | "restaurants" | "tenants" | "activity" | "diagnostics" | "audit" | "reports" | "detail";
type Modal = "create" | "edit" | "rotate" | "toggle" | null;
type TenantLifecycleAction = "archive" | "restore";
type TenantLifecyclePreview = {
  tenant: Pick<TenantRegistryEntry, "id" | "code" | "name" | "status">;
  records: {
    branches: number;
    domains: number;
    verifiedDomains: number;
    memberships: number;
    customers: number;
    orders: number;
    payments: number;
    openOrders: number;
    platformSites: number;
  };
  canArchive: boolean;
  blockReason: string | null;
  restoreStatus: Exclude<TenantRegistryEntry["status"], "ARCHIVED"> | null;
};

const eventLabels: Record<string, string> = {
  ORDER_STATUS_CHANGED: "Buyurtma holati o'zgardi", KITCHEN_TICKET_CHANGED: "Oshxona buyurtmani yangiladi",
  DEVICE_DISCONNECTED: "Qurilma uzildi", PRINTER_FAILED: "Printerda xato", AGENT_CONNECTED: "Server ulandi",
  AGENT_DISCONNECTED: "Server uzildi", SERVICE_DEGRADED: "Server xizmatida nosozlik", SERVICE_RECOVERED: "Server xizmati tiklandi",
  WEBSITE_OFFLINE: "Sayt ishlamayapti", WEBSITE_ONLINE: "Sayt tiklandi", API_OFFLINE: "API ishlamayapti", API_ONLINE: "API tiklandi",
};

const auditLabels: Record<string, string> = {
  PLATFORM_SITE_CREATED: "Restoran monitoringga qo'shildi",
  PLATFORM_SITE_UPDATED: "Restoran sozlamalari o'zgartirildi",
  PLATFORM_SITE_TOKEN_ROTATED: "Agent tokeni yangilandi",
  PLATFORM_EVENT_ACKNOWLEDGED: "Alert ko'rib chiqildi",
  PLATFORM_TENANT_DOMAIN_CREATED: "Restoran domeni qo'shildi",
  PLATFORM_TENANT_DOMAIN_VERIFIED: "Restoran domeni tasdiqlandi",
  PLATFORM_TENANT_DOMAIN_CHALLENGE_ROTATED: "Domen DNS kodi yangilandi",
  PLATFORM_TENANT_DOMAIN_DISABLED: "Restoran domeni o'chirildi",
  PLATFORM_TENANT_CREATED: "Restoran yaratildi",
  PLATFORM_TENANT_ONBOARDED: "Restoran va egasi tayyorlandi",
  PLATFORM_TENANT_FEATURES_UPDATED: "Restoran funksiyalari yangilandi",
  PLATFORM_TENANT_BRANCH_CREATED: "Filial yaratildi",
  PLATFORM_TENANT_MEMBERSHIP_CREATED: "Xodim biriktirildi",
  PLATFORM_TENANT_MEMBERSHIP_SUSPENDED: "Xodim kirishi to‘xtatildi",
  PLATFORM_TENANT_MEMBERSHIP_ACTIVATED: "Xodim kirishi tiklandi",
  PLATFORM_TENANT_MEMBERSHIP_ROLES_REPLACED: "Xodim rollari yangilandi",
  PLATFORM_TENANT_ARCHIVED: "Restoran arxivlandi",
  PLATFORM_TENANT_RESTORED: "Restoran tiklandi",
};

function auditSummary(entry: PlatformAuditEntry) {
  const metadata = entry.metadata || {};
  if (entry.action === "PLATFORM_SITE_CREATED") return `${String(metadata.name || "Restoran")} · ${String(metadata.productCode || "")}`;
  if (entry.action === "PLATFORM_SITE_UPDATED") {
    const fields = metadata.changedFields;
    const siteName = String(metadata.siteName || "Restoran");
    return Array.isArray(fields) ? `${siteName} · o'zgargan: ${fields.map(String).join(", ")}` : `${siteName} sozlamalari yangilandi`;
  }
  if (entry.action === "PLATFORM_SITE_TOKEN_ROTATED") return `${String(metadata.siteName || "Restoran")} · agent tokeni almashtirildi`;
  if (entry.action === "PLATFORM_EVENT_ACKNOWLEDGED") return `${String(metadata.siteName || "Restoran")} · hodisa kodi: ${String(metadata.code || "—")}`;
  if (entry.entity === "BRANCH") return `${String(metadata.name || "Filial")} · ${String(metadata.code || "—")}`;
  if (entry.entity === "TENANT_MEMBERSHIP") return Array.isArray(metadata.roleCodes) ? metadata.roleCodes.map(String).join(", ") : String(metadata.status || "A’zolik holati yangilandi");
  if (entry.action === "PLATFORM_TENANT_FEATURES_UPDATED") return Array.isArray(metadata.enabledCodes) ? `${metadata.enabledCodes.length} ta faol funksiya` : "Funksiyalar yangilandi";
  if (entry.entity === "TENANT_DOMAIN") return `${String(metadata.hostname || "Domen")} · tenant: ${String(metadata.tenantId || "—")}`;
  if (entry.entity === "RESTAURANT_TENANT") {
    const tenant = String(metadata.name || "Restoran");
    const code = String(metadata.code || "");
    return code ? `${tenant} · ${code}` : tenant;
  }
  return entry.entityId || entry.entity;
}

function dateLabel(value: string | null | undefined) {
  if (!value) return "Hali yo'q";
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return "Noma'lum";
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tashkent", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const valueFor = (type: string) => parts.find(part => part.type === type)?.value || "";
  const months = ["yan", "fev", "mar", "apr", "may", "iyn", "iyl", "avg", "sen", "okt", "noy", "dek"];
  return `${valueFor("day")}-${months[Number(valueFor("month")) - 1]}, ${valueFor("hour")}:${valueFor("minute")}`;
}

function deviceTypeLabel(type: string) {
  return ({ POS_TERMINAL: "Kassa", KITCHEN_DISPLAY: "Oshxona ekrani", PRINT_AGENT: "Chop etish agenti", ADMIN_DEVICE: "Admin qurilmasi", OTHER: "Boshqa qurilma", MIXED: "Boshqa versiyalar" } as Record<string, string>)[type] || type;
}

function downloadReportCsv(reports: PlatformReports) {
  const rows = [
    ["Sana UTC", "Yopilgan buyurtmalar", "Bekor qilingan", "Yopilgan buyurtmalar summasi"],
    ...reports.daily.map(day => [day.day, String(day.completedOrders), String(day.cancelledOrders), String(day.completedOrderTotal)]),
  ];
  const csv = `\uFEFF${rows.map(row => row.map(value => `"${value.replaceAll('"', '""')}"`).join(",")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `bestteam-hisobot-${reports.days}-kun.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function monitoringProbeText(status: Probe["status"]) {
  return { ONLINE: "Ishlayapti", OFFLINE: "Ulanmagan", UNKNOWN: "Tekshirilmagan", STALE: "Ma’lumot eskirgan" }[status];
}

function probeText(probe: Probe) {
  if (probe.status === "ONLINE") return probe.latencyMs == null ? "Ishlayapti" : `${probe.latencyMs} ms`;
  return probe.status === "OFFLINE" ? "Ishlamayapti" : probe.status === "STALE" ? "Ma’lumot eskirgan" : "Tekshirilmagan";
}

function eventRecommendation(code: string) {
  const actions: Record<string, string> = {
    WEBSITE_OFFLINE: "Domen DNS yozuvi, TLS sertifikati va web xizmati holatini tekshiring.",
    API_OFFLINE: "Backend xizmati va uning /health endpointi loglarini tekshiring.",
    AGENT_DISCONNECTED: "Agent URL, token va backend heartbeat loglarini tekshiring.",
    SERVICE_DEGRADED: "Restoran backendidagi baza/Redis holati va servis loglarini tekshiring.",
    PRINTER_FAILED: "Printer ulanishi va qayta yuboriladigan bosma navbatini tekshiring.",
    DEVICE_DISCONNECTED: "Qurilma quvvati, tarmog'i va oxirgi aloqa vaqtini tekshiring.",
  };
  return actions[code];
}

function eventTone(code: string): "danger" | "warning" | "healthy" | "neutral" {
  if (["WEBSITE_OFFLINE", "API_OFFLINE", "AGENT_DISCONNECTED", "PRINTER_FAILED"].includes(code)) return "danger";
  if (["SERVICE_DEGRADED", "DEVICE_DISCONNECTED"].includes(code)) return "warning";
  if (["WEBSITE_ONLINE", "API_ONLINE", "AGENT_CONNECTED", "SERVICE_RECOVERED"].includes(code)) return "healthy";
  return "neutral";
}
function EventMarker({ code }: { code: string }) {
  const tone = eventTone(code);
  const label = { danger: "Xatolik", warning: "Diqqat", healthy: "Tiklandi", neutral: "Hodisa" }[tone];
  return <span className={`global-event-icon tone-${tone}`} aria-label={label} title={label}>{tone === "danger" || tone === "warning" ? <AlertTriangle size={17} /> : tone === "healthy" ? <Check size={17} /> : <Activity size={17} />}</span>;
}

function siteStatus(site: Site): "healthy" | "warning" | "danger" | "neutral" {
  if (!site.isActive) return "neutral";
  if (site.website.status === "OFFLINE" || site.api.status === "OFFLINE" || site.agentStatus === "OFFLINE") return "danger";
  if (site.website.status !== "ONLINE" || site.api.status !== "ONLINE" || site.agentStatus !== "ONLINE") return "warning";
  return "healthy";
}

function requiresAcknowledgement(code: string) {
  return code === "WEBSITE_OFFLINE" || code === "API_OFFLINE" || code === "AGENT_DISCONNECTED" || code === "SERVICE_DEGRADED" || code === "PRINTER_FAILED" || code === "DEVICE_DISCONNECTED";
}

function hasLiveHeartbeat(site: Site) {
  return site.businessDataAvailable && (site.agentStatus === "ONLINE" || site.agentStatus === "DEGRADED");
}

function statusText(status: ReturnType<typeof siteStatus>) {
  return { healthy: "Sog'lom", warning: "E'tibor kerak", danger: "Nosozlik", neutral: "Kuzatuv o'chiq" }[status];
}

function Status({ status, label }: { status: string; label?: string }) {
  const tone = ["ONLINE", "OPEN", "healthy", "ok"].includes(status) ? "healthy" : ["OFFLINE", "danger", "down", "error"].includes(status) ? "danger" : ["UNKNOWN", "STALE", "WAITING", "DEGRADED", "degraded", "warning"].includes(status) ? "warning" : "neutral";
  return <span className={`status status-${tone}`}><span className="status-dot" />{label || status}</span>;
}

function Empty({ children }: { children: ReactNode }) { return <div className="empty"><CircleHelp size={22} /><span>{children}</span></div>; }
function needsBranchRole(codes: string[], roles: TenantRoleOption[]) {
  return roles.some(role => role.isBranchScoped && codes.includes(role.code));
}

function RolePicker({ idPrefix, roles, selectedCodes, onChange }: { idPrefix: string; roles: TenantRoleOption[]; selectedCodes: string[]; onChange: (codes: string[]) => void }) {
  return <fieldset className="tenant-role-picker"><legend>Restoran rollari</legend>{roles.length ? roles.map(role => <label className="tenant-role-option" key={role.id} htmlFor={`${idPrefix}-${role.code}`}><input id={`${idPrefix}-${role.code}`} type="checkbox" checked={selectedCodes.includes(role.code)} onChange={event => onChange(event.target.checked ? [...selectedCodes, role.code] : selectedCodes.filter(code => code !== role.code))} /><span><strong>{role.name}</strong><small>{role.isBranchScoped ? "Filial roli" : "Restoran darajasidagi rol"}</small></span></label>) : <small className="muted">Biriktirish mumkin bo'lgan faol rol topilmadi.</small>}</fieldset>;
}


export function OwnerConsole({ view, siteId }: { view: View; siteId?: string }) {
  const router = useRouter();
  const [session, setSession] = useState<AuthSession | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  const [tenants, setTenants] = useState<TenantRegistryEntry[]>([]);
  const [navTenantCount, setNavTenantCount] = useState<number | null>(null);
  const [tenantsLoading, setTenantsLoading] = useState(true);
  const [tenantsError, setTenantsError] = useState("");
  const [tenantCreateOpen, setTenantCreateOpen] = useState(false);
  const [membershipTenantId, setMembershipTenantId] = useState("");
  const [tenantMemberships, setTenantMemberships] = useState<TenantMembership[]>([]);
  const [tenantRoleOptions, setTenantRoleOptions] = useState<TenantRoleOption[]>([]);
  const [membershipsLoading, setMembershipsLoading] = useState(false);
  const [membershipBusy, setMembershipBusy] = useState("");
  const [membershipError, setMembershipError] = useState("");
  const [membershipIdentifier, setMembershipIdentifier] = useState("");
  const [membershipRoleCodes, setMembershipRoleCodes] = useState<string[]>([]);
  const [membershipBranchId, setMembershipBranchId] = useState("");
  const [editingMembershipId, setEditingMembershipId] = useState("");
  const [editingRoleCodes, setEditingRoleCodes] = useState<string[]>([]);
  const [editingBranchId, setEditingBranchId] = useState("");
  const membershipRequest = useRef(0);
  const [branchCreateTenantId, setBranchCreateTenantId] = useState("");
  const [branchCreateCode, setBranchCreateCode] = useState("");
  const [branchCreateName, setBranchCreateName] = useState("");
  const [branchCreateAddress, setBranchCreateAddress] = useState("");
  const [branchCreatePhone, setBranchCreatePhone] = useState("");
  const [branchCreateBusy, setBranchCreateBusy] = useState(false);
  const [branchCreateError, setBranchCreateError] = useState("");
  const [domainTenantId, setDomainTenantId] = useState("");
  const [setupTenantId, setSetupTenantId] = useState("");
  const [domainHostname, setDomainHostname] = useState("");
  const [domainBusy, setDomainBusy] = useState(false);
  const [domainError, setDomainError] = useState("");
  const [domainChallenge, setDomainChallenge] = useState<{ tenantId: string; domainId: string; hostname: string; name: string; value: string } | null>(null);
  const [tenantQuery, setTenantQuery] = useState("");
  const [tenantStatus, setTenantStatus] = useState<"all" | TenantRegistryEntry["status"]>("all");
  const lifecycleRequestId = useRef(0);
  const [tenantLifecycleTarget, setTenantLifecycleTarget] = useState<{ tenant: TenantRegistryEntry; action: TenantLifecycleAction } | null>(null);
  const [tenantLifecyclePreview, setTenantLifecyclePreview] = useState<TenantLifecyclePreview | null>(null);
  const [tenantLifecycleConfirmation, setTenantLifecycleConfirmation] = useState("");
  const [tenantLifecycleReason, setTenantLifecycleReason] = useState("");
  const [tenantLifecycleLoading, setTenantLifecycleLoading] = useState(false);
  const [tenantLifecycleBusy, setTenantLifecycleBusy] = useState(false);
  const [tenantLifecycleError, setTenantLifecycleError] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sitesCheckedAt, setSitesCheckedAt] = useState<Date | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [notice, setNotice] = useState("");
  const [modalError, setModalError] = useState("");
  const [mobileNav, setMobileNav] = useState(false);
  useEffect(() => {
    if (!mobileNav) return;
    const desktop = window.matchMedia("(min-width: 761px)");
    const onDesktop = () => { if (desktop.matches) setMobileNav(false); };
    desktop.addEventListener("change",onDesktop);
    onDesktop();
    return () => desktop.removeEventListener("change",onDesktop);
  }, [mobileNav]);

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const appliedMonitoringReturn = useRef(false);
  function rememberMonitoringRow(id: string, event: React.MouseEvent<HTMLAnchorElement>) {
    if (!session || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    monitoringReturn = { userId: session.user.id, id, query, filter, scroll: window.scrollY, at: Date.now() };
  }
  useEffect(() => {
    if (view !== "restaurants" || !session || appliedMonitoringReturn.current) return;
    const saved = monitoringReturn;
    if (!saved || saved.userId !== session.user.id || Date.now() - saved.at > 30 * 60 * 1000) return;
    appliedMonitoringReturn.current = true;
    setQuery(saved.query); setFilter(saved.filter);
  }, [view, session]);
  useEffect(() => {
    if (view !== "restaurants" || !session || loading || !appliedMonitoringReturn.current) return;
    const saved = monitoringReturn;
    if (!saved || saved.userId !== session.user.id || query !== saved.query || filter !== saved.filter) return;
    const target = Array.from(document.querySelectorAll<HTMLElement>("[data-monitoring-site]")).find(row => row.dataset.monitoringSite === saved.id);
    if (!target) return;
    const frame = requestAnimationFrame(() => {
      window.scrollTo({ top: saved.scroll, behavior: "instant" });
      monitoringReturn = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [view, session, loading, sites, query, filter]);

  const [modal, setModal] = useState<Modal>(null);
  const [provisioned, setProvisioned] = useState<ProvisionedAgent | null>(null);
  const [name, setName] = useState("");
  const [productCode, setProductCode] = useState("MAZETTO_FOOD");
  const [tenantId, setTenantId] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [apiHealthUrl, setApiHealthUrl] = useState("");
  const [branchId, setBranchId] = useState("");
  const [events, setEvents] = useState<SiteEvent[]>([]);
  const [eventsError, setEventsError] = useState("");
  const [eventsLoading, setEventsLoading] = useState(false);
  const [globalEvents, setGlobalEvents] = useState<GlobalSiteEvent[]>([]);
  const [globalError, setGlobalError] = useState("");
  const [globalLoading, setGlobalLoading] = useState(false);
  const [activitySiteId, setActivitySiteId] = useState("");
  const [eventFilter, setEventFilter] = useState<"all" | "open" | "acknowledged">("all");
  const [acknowledgingId, setAcknowledgingId] = useState("");
  const [auditEntries, setAuditEntries] = useState<PlatformAuditEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState("");
  const [auditHasNext, setAuditHasNext] = useState(false);
  const [auditOffset, setAuditOffset] = useState(0);
  const [auditQuery, setAuditQuery] = useState("");
  const [auditRetry, setAuditRetry] = useState(0);
  const [reportDays, setReportDays] = useState<7 | 14>(14);
  const [reports, setReports] = useState<PlatformReports | null>(null);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [reportsError, setReportsError] = useState("");
  const [platformHealth, setPlatformHealth] = useState<PlatformHealth | null>(null);
  const [platformHealthError, setPlatformHealthError] = useState("");
  const [diagnostics, setDiagnostics] = useState<PlatformDiagnostic[]>([]);
  const [diagnosticsSiteId, setDiagnosticsSiteId] = useState("");
  const [diagnosticsSeverity, setDiagnosticsSeverity] = useState<"all" | "warning" | "error">("all");
  const [diagnosticsService, setDiagnosticsService] = useState<"all" | PlatformDiagnostic["service"]>("all");
  const [diagnosticsQuery, setDiagnosticsQuery] = useState("");
  const [diagnosticsRefresh, setDiagnosticsRefresh] = useState(0);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  const [diagnosticsError, setDiagnosticsError] = useState("");
  const domainTenant = tenants.find(tenant => tenant.id === domainTenantId);
  const setupTenant = tenants.find(tenant => tenant.id === setupTenantId);
  const membershipTenant = tenants.find(tenant => tenant.id === membershipTenantId);
  const editingMembership = tenantMemberships.find(membership => membership.id === editingMembershipId);
  const setupVerifiedDomains = setupTenant?.domains.filter(domain => domain.status === "VERIFIED").length || 0;
  const setupMonitoringHealthy = Boolean(setupTenant?.platformSites.length) && setupTenant!.platformSites.every(site =>
    site.isActive && site.website.status === "ONLINE" && site.api.status === "ONLINE" && site.agentStatus === "ONLINE",
  );

  useEffect(() => {
    if (view !== "restaurants") return;
    const requested = new URLSearchParams(window.location.search).get("filter") || "";
    const allowed = ["all", "healthy", "warning", "danger", "neutral", "queue"];
    setFilter(allowed.includes(requested) ? requested : "all");
  }, [view]);

  const selected = useMemo(() => sites.find(site => site.id === siteId), [sites, siteId]);
  const loadSites = useCallback(async () => {
    try { setSites(await apiRequest<Site[]>("/platform/sites")); setSitesCheckedAt(new Date()); setError(""); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Restoranlarni yuklab bo'lmadi."); }
    finally { setLoading(false); }
  }, []);
  const loadTenants = useCallback(async () => {
    const requestToken = readSession()?.accessToken;
    setTenantsLoading(true);
    try {
      const data = await apiRequest<TenantRegistryEntry[]>("/platform/tenants");
      setTenants(data); setTenantsError("");
      const count = data.filter(tenant => tenant.status !== "ARCHIVED").length;
      setNavTenantCount(count);
      const stored = readSession();
      if (stored && stored.accessToken === requestToken) tenantCountSnapshot = { token: stored.accessToken, count, checkedAt: Date.now() };
    }
    catch (caught) { setTenantsError(caught instanceof Error ? caught.message : "Tenant reyestrini yuklab bo‘lmadi."); }
    finally { setTenantsLoading(false); }
  }, []);
  const loadTenantMemberships = useCallback(async (tenantId: string) => {
    const requestId = ++membershipRequest.current;
    setMembershipsLoading(true);
    setMembershipError("");
    try {
      const encodedTenantId = encodeURIComponent(tenantId);
      const [members, roles] = await Promise.all([
        apiRequest<TenantMembership[]>(`/platform/tenants/${encodedTenantId}/memberships`),
        apiRequest<TenantRoleOption[]>(`/platform/tenants/${encodedTenantId}/membership-role-options`),
      ]);
      if (requestId === membershipRequest.current) {
        setTenantMemberships(members);
        setTenantRoleOptions(roles);
      }
    } catch (caught) {
      if (requestId === membershipRequest.current) {
        setMembershipError(caught instanceof Error ? caught.message : "Restoran a'zolarini yuklab bo'lmadi.");
      }
    } finally {
      if (requestId === membershipRequest.current) setMembershipsLoading(false);
    }
  }, []);

  function toggleTenantMemberships(tenantId: string) {
    if (membershipTenantId === tenantId) {
      membershipRequest.current += 1;
      setMembershipTenantId("");
      setTenantMemberships([]);
      setTenantRoleOptions([]);
      setMembershipError("");
      setEditingMembershipId("");
      return;
    }
    setMembershipTenantId(tenantId);
    setTenantMemberships([]);
    setTenantRoleOptions([]);
    setMembershipIdentifier("");
    setMembershipRoleCodes([]);
    setMembershipBranchId("");
    setEditingMembershipId("");
    void loadTenantMemberships(tenantId);
  }

  async function submitTenantMembership(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!membershipTenant || !membershipRoleCodes.length) return;
    setMembershipBusy("create");
    setMembershipError("");
    try {
      await apiRequest<TenantMembership>(`/platform/tenants/${encodeURIComponent(membershipTenant.id)}/memberships`, {
        method: "POST",
        body: JSON.stringify({ identifier: membershipIdentifier.trim(), branchId: membershipBranchId || undefined, roleCodes: membershipRoleCodes }),
      });
      setMembershipIdentifier("");
      setMembershipRoleCodes([]);
      setMembershipBranchId("");
      setNotice(`${membershipTenant.name} restoraniga a'zo biriktirildi.`);
      await loadTenantMemberships(membershipTenant.id);
    } catch (caught) {
      setMembershipError(caught instanceof Error ? caught.message : "A'zolikni yaratib bo'lmadi.");
    } finally {
      setMembershipBusy("");
    }
  }

  async function updateTenantMembershipStatus(membership: TenantMembership) {
    if (!membershipTenant || !window.confirm(`${membership.user.displayName || membership.user.email || membership.user.phone || "Foydalanuvchi"} a'zoligini ${membership.status === "ACTIVE" ? "to'xtatasizmi" : "qayta faollashtirasizmi"}?`)) return;
    const nextStatus = membership.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
    setMembershipBusy(membership.id);
    setMembershipError("");
    try {
      await apiRequest(`/platform/tenants/${encodeURIComponent(membershipTenant.id)}/memberships/${encodeURIComponent(membership.id)}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadTenantMemberships(membershipTenant.id);
      setNotice(nextStatus === "SUSPENDED" ? "Restoran a'zoligi to'xtatildi." : "Restoran a'zoligi faollashtirildi.");
    } catch (caught) {
      setMembershipError(caught instanceof Error ? caught.message : "A'zolik holatini o'zgartirib bo'lmadi.");
    } finally {
      setMembershipBusy("");
    }
  }

  async function submitTenantMembershipRoles(event: FormEvent<HTMLFormElement>, membership: TenantMembership) {
    event.preventDefault();
    if (!membershipTenant || !editingRoleCodes.length) return;
    setMembershipBusy(membership.id);
    setMembershipError("");
    try {
      await apiRequest<TenantMembership>(`/platform/tenants/${encodeURIComponent(membershipTenant.id)}/memberships/${encodeURIComponent(membership.id)}/roles`, {
        method: "PATCH",
        body: JSON.stringify({ roleCodes: editingRoleCodes, branchId: editingBranchId || undefined }),
      });
      setEditingMembershipId("");
      await loadTenantMemberships(membershipTenant.id);
      setNotice("Restoran a'zosining rollari yangilandi.");
    } catch (caught) {
      setMembershipError(caught instanceof Error ? caught.message : "A'zolik rollarini o'zgartirib bo'lmadi.");
    } finally {
      setMembershipBusy("");
    }
  }

  useEffect(() => {
    let active = true;
    restoreSession().then(value => { if (active) { setSession(value); void loadSites(); } }).catch(() => {
      if (active) router.replace("/login");
    });
    return () => { active = false; };
  }, [loadSites, router]);

  useEffect(() => {
    if (!session) return;
    const timer = window.setInterval(() => { if (!document.hidden) void loadSites(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [session, loadSites]);

  useEffect(() => {
    if (!session) return;
    if (view !== "tenants" && view !== "overview") {
      const count = tenantCountSnapshot;
      if (refreshVersion === 0 && count && count.token === session.accessToken && Date.now() - count.checkedAt < 30_000) {
        setNavTenantCount(count.count); setTenantsLoading(false); return;
      }
      void loadTenants(); return;
    }
    void loadTenants();
    const timer = window.setInterval(() => { if (!document.hidden) void loadTenants(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [session, loadTenants, view, refreshVersion]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    const checkHealth = async () => {
      try {
        const result = await apiRequest<PlatformHealth>("/health");
        if (active) { setPlatformHealth(result); setPlatformHealthError(""); }
      } catch (caught) {
        if (active) setPlatformHealthError(caught instanceof Error ? caught.message : "Markaziy serverga ulanib bo'lmadi.");
      }
    };
    void checkHealth();
    const timer = window.setInterval(() => { if (!document.hidden) void checkHealth(); }, 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [session, refreshVersion]);

  useEffect(() => {
    if (!session || (view !== "overview" && view !== "activity")) return;
    let active = true;
    const load = async () => {
      try {
        const value = await apiRequest<GlobalSiteEvent[]>(`/platform/events?limit=${view === "overview" ? 8 : 100}${view === "activity" && activitySiteId ? `&siteId=${encodeURIComponent(activitySiteId)}` : ""}${view === "activity" ? `&state=${eventFilter}` : ""}`);
        if (active) { setGlobalEvents(value); setGlobalError(""); }
      } catch (caught) {
        if (active) setGlobalError(caught instanceof Error ? caught.message : "Hodisalarni yuklab bo'lmadi.");
      } finally { if (active) setGlobalLoading(false); }
    };
    setGlobalLoading(true);
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [session, view, activitySiteId, eventFilter, refreshVersion]);

  useEffect(() => {
    if (!session || view !== "audit") return;
    let active = true;
    const controller = new AbortController();
    setAuditLoading(true);
    setAuditError("");
    const search = auditQuery.trim();
    const timer = window.setTimeout(() => { void apiRequest<PlatformAuditPage>(`/platform/audit?limit=50&offset=${auditOffset}${search ? `&q=${encodeURIComponent(search)}` : ""}`, {signal:controller.signal})
      .then(value => { if (active) { if (!Array.isArray(value?.entries) || typeof value.hasNext !== "boolean") throw new Error("Jurnal javobi noto‘g‘ri. Qayta urinib ko‘ring."); setAuditEntries(value.entries); setAuditHasNext(value.hasNext); setAuditError(""); } })
      .catch(caught => { if (active) setAuditError(caught instanceof Error ? caught.message : "Boshqaruv jurnalini yuklab bo'lmadi."); })
      .finally(() => { if (active) setAuditLoading(false); }); }, search ? 300 : 0);
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [session, view, auditOffset, auditQuery, refreshVersion, auditRetry]);

  useEffect(() => {
    if (!session || view !== "reports") return;
    let active = true;
    let inFlight = false;
    setReportsError("");
    const refreshReport = () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      setReportsLoading(true);
      void apiRequest<PlatformReports>(`/platform/reports?days=${reportDays}`)
        .then(value => { if (active) { if (!Array.isArray(value?.daily) || !Array.isArray(value?.sites) || value.sites.some(site=>!Array.isArray(site.reports))) throw new Error("Hisobot javobi noto‘g‘ri. Qayta urinib ko‘ring."); setReports(value); setReportsError(""); } })
        .catch(caught => { if (active) setReportsError(caught instanceof Error ? caught.message : "Hisobotni yuklab bo'lmadi."); })
        .finally(() => { inFlight = false; if (active) setReportsLoading(false); });
    };
    refreshReport();
    const timer = window.setInterval(refreshReport, 60_000);
    document.addEventListener("visibilitychange", refreshReport);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", refreshReport); };
  }, [session, view, reportDays, refreshVersion]);

  useEffect(() => {
    if (!session || view !== "diagnostics") return;
    let active = true;
    const load = async () => {
      try {
        const params = new URLSearchParams({ limit: "200" });
        if (diagnosticsSiteId) params.set("siteId", diagnosticsSiteId);
        if (diagnosticsSeverity !== "all") params.set("severity", diagnosticsSeverity);
        const value = await apiRequest<PlatformDiagnostic[]>(`/platform/diagnostics?${params}`);
        if (active) { setDiagnostics(value); setDiagnosticsError(""); }
      } catch (caught) {
        if (active) setDiagnosticsError(caught instanceof Error ? caught.message : "Diagnostika jurnalini yuklab bo'lmadi.");
      } finally { if (active) setDiagnosticsLoading(false); }
    };
    setDiagnosticsLoading(true);
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [session, view, diagnosticsSiteId, diagnosticsSeverity, diagnosticsRefresh, refreshVersion]);

  useEffect(() => {
    if (!selected) return;
    let active = true;
    apiRequest<SiteEvent[]>(`/platform/sites/${selected.id}/events?limit=50${branchId ? `&branchId=${encodeURIComponent(branchId)}` : ""}`)
      .then(value => { if (active) { setEvents(value); setEventsError(""); setEventsLoading(false); } })
      .catch(caught => { if (active) { setEventsError(caught instanceof Error ? caught.message : "Hodisalarni yuklab bo'lmadi."); setEventsLoading(false); } });
    return () => { active = false; };
  }, [selected?.id, branchId, sites]);

  const filtered = sites.filter(site => {
    const text = `${site.name} ${site.siteKey} ${site.productCode}`.toLowerCase();
    const matchesFilter = filter === "all" || (filter === "queue"
      ? hasLiveHeartbeat(site) && (site.heartbeat?.totals.kitchenQueue ?? 0) > 0
      : siteStatus(site) === filter);
    return text.includes(query.trim().toLowerCase()) && matchesFilter;
  });

  const normalizedDiagnosticsQuery = diagnosticsQuery.trim().toLocaleLowerCase();
  const filteredDiagnostics = diagnostics.filter(item => {
    const text = `${item.site.name} ${item.site.productCode} ${item.code} ${item.service}`.toLocaleLowerCase();
    return (!normalizedDiagnosticsQuery || text.includes(normalizedDiagnosticsQuery))
      && (diagnosticsService === "all" || item.service === diagnosticsService);
  });
  const hasDiagnosticsFilters = Boolean(normalizedDiagnosticsQuery || diagnosticsSiteId
    || diagnosticsSeverity !== "all" || diagnosticsService !== "all");
  const normalizedTenantQuery = tenantQuery.trim().toLocaleLowerCase();
  const filteredTenants = tenants.filter(tenant => {
    const text = `${tenant.name} ${tenant.code} ${tenant.domains.map(domain => domain.hostname).join(" ")}`.toLocaleLowerCase();
    return (!normalizedTenantQuery || text.includes(normalizedTenantQuery))
      && (tenantStatus === "all" ? tenant.status !== "ARCHIVED" : tenant.status === tenantStatus);
  });
  const visibleTenantCount = tenants.filter(tenant => tenant.status !== "ARCHIVED").length;
  const archivedTenantCount = tenants.filter(tenant => tenant.status === "ARCHIVED").length;
  const activeTenantCount = tenants.filter(tenant => tenant.status === "ACTIVE").length;
  const pendingDomainCount = tenants.filter(tenant => tenant.status !== "ARCHIVED")
    .reduce((count, tenant) => count + tenant.domains.filter(domain => domain.status === "PENDING").length, 0);
  const orderReadyBranchCount = tenants.reduce((count, tenant) => count + (tenant.status === "ACTIVE"
    ? tenant.branches.filter(branch => branch.isActive && !branch.isTemporarilyClosed && branch.acceptsOrders).length
    : 0), 0);
  const attention = sites.filter(site => siteStatus(site) !== "healthy" && site.isActive);
  const healthy = sites.filter(site => siteStatus(site) === "healthy").length;
  const offline = sites.filter(site => siteStatus(site) === "danger").length;
  const queueSummary = summarizeKitchenQueue(sites);
  const queue = queueSummary.queue;
  const monitoringKnown = !!sitesCheckedAt && !error && !loading;
  const queueKnown = monitoringKnown && queueSummary.complete;
  const reportsCurrent = reports?.days === reportDays && !reportsError
    && Date.now() - new Date(reports.generatedAt).valueOf() < 180_000;
  const reportExportReady = reportsCurrent && !reportsLoading && reports?.available && reports.complete;
  const visibleGlobalEvents = globalEvents.filter(event => eventFilter === "all" || (eventFilter === "open" ? requiresAcknowledgement(event.code) && !event.acknowledgedAt : Boolean(event.acknowledgedAt)));
  const reportTotals = reports?.daily.reduce((total, day) => ({
    completedOrders: total.completedOrders + day.completedOrders,
    cancelledOrders: total.cancelledOrders + day.cancelledOrders,
    completedOrderTotal: total.completedOrderTotal + day.completedOrderTotal,
  }), { completedOrders: 0, cancelledOrders: 0, completedOrderTotal: 0 });
  const reportMax = Math.max(1, ...(reports?.daily.map(day => day.completedOrderTotal) || []));
  const rankedReportSites = (reports?.sites || []).map(site => ({
    ...site,
    completedOrders: site.reports.reduce((sum, day) => sum + day.completedOrders, 0),
    cancelledOrders: site.reports.reduce((sum, day) => sum + day.cancelledOrders, 0),
    completedOrderTotal: site.reports.reduce((sum, day) => sum + day.completedOrderTotal, 0),
  })).sort((a, b) => b.completedOrderTotal - a.completedOrderTotal);
  const moneyLabel = (value: number) => `${new Intl.NumberFormat("uz-UZ", { maximumFractionDigits: 0 }).format(value)} so'm`;

  async function changeOwnPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordError("");
    if (newPassword.length < 12 || newPassword.length > 128) {
      setPasswordError("Yangi parol 12–128 belgidan iborat bo'lsin.");
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError("Yangi parol joriy paroldan farq qilishi kerak.");
      return;
    }
    if (newPassword !== passwordConfirmation) {
      setPasswordError("Yangi parollar mos kelmadi.");
      return;
    }

    setPasswordBusy(true);
    try {
      await apiRequest("/staff/me/password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword, confirmation: passwordConfirmation }),
      });
      saveSession(null);
      router.replace("/login?passwordChanged=1");
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "";
      setPasswordError(message === "Current password is invalid" ? "Joriy parol noto'g'ri." : message || "Parolni o'zgartirib bo'lmadi.");
    } finally {
      setPasswordBusy(false);
    }
  }

  async function acknowledgeEvent(event: GlobalSiteEvent) {
    setAcknowledgingId(event.id);
    try {
      const result = await apiRequest<Pick<GlobalSiteEvent, "acknowledgedAt" | "acknowledgedById" | "acknowledgedBy">>(`/platform/events/${event.id}/acknowledge`, { method: "POST" });
      setGlobalEvents(current => current.map(item => item.id === event.id ? { ...item, ...result } : item));
      setNotice("Hodisa ko'rib chiqildi.");
      setGlobalError("");
    } catch (caught) {
      setGlobalError(caught instanceof Error ? caught.message : "Hodisani tasdiqlab bo'lmadi.");
    } finally { setAcknowledgingId(""); }
  }

  async function copyDiagnostics(site: Site) {
    const data = site.heartbeat;
    const lines = [
      `Restoran: ${site.name} (${site.productCode})`,
      `Holat: ${statusText(siteStatus(site))}`,
      `Tekshiruv vaqti: ${dateLabel(site.lastHeartbeatAt)}`,
      `Sayt: ${site.website.status} (${site.website.statusCode ?? "—"}) ${site.website.error || ""}`,
      `API: ${site.api.status} (${site.api.statusCode ?? "—"}) ${site.api.error || ""}`,
      `Backend: ${data?.services.backend || "UNKNOWN"}; baza: ${data?.services.database || "UNKNOWN"}; Redis: ${data?.services.redis || "UNKNOWN"}`,
      `Filiallar: ${data?.totals.branchCount ?? "—"}; faol buyurtmalar: ${data?.totals.openOrders ?? "—"}; oshxona navbati: ${data?.totals.kitchenQueue ?? "—"}`,
      `Qurilmalar: ${data?.totals.onlineDevices ?? "—"} onlayn / ${data?.totals.offlineDevices ?? "—"} oflayn; bosma navbat xatolari: ${data?.totals.deadPrintJobs ?? "—"}`,
      `Zaxira: ${data?.backup?.status || "noma'lum"}; tiklash sinovi: ${data?.backup?.restoreTested ? "o'tgan" : "o'tkazilmagan"}`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setNotice("Maxfiy mijoz ma'lumotlarisiz tashxis nusxalandi.");
    } catch {
      setNotice("Tashxisni nusxalash uchun brauzer ruxsati kerak.");
    }
  }

  function openCreate() {
    setName(""); setProductCode("MAZETTO_FOOD"); setWebsiteUrl(""); setApiHealthUrl("");
    setTenantId(""); void loadTenants();
    setProvisioned(null); setModalError(""); setModal("create");
  }
  function openEdit(site: Site) {
    setName(site.name); setProductCode(site.productCode); setTenantId(site.tenantId || ""); setWebsiteUrl(site.websiteUrl); setApiHealthUrl(site.apiHealthUrl); setModalError(""); setModal("edit"); void loadTenants();
  }
  async function submitSite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setNotice(""); setModalError("");
    try {
      const body = JSON.stringify({ name: name.trim(), productCode: productCode.trim(), tenantId: tenantId || null, websiteUrl: websiteUrl.trim(), apiHealthUrl: apiHealthUrl.trim() });
      if (modal === "edit" && selected) {
        await apiRequest(`/platform/sites/${selected.id}`, { method: "PATCH", body });
        setNotice("Restoran ma'lumotlari saqlandi."); setModal(null);
      } else {
        const result = await apiRequest<ProvisionedAgent>("/platform/sites", { method: "POST", body });
        setProvisioned(result); setNotice("Monitoring obyekti qo'shildi. Agent tokenini hozir saqlang.");
      }
      await Promise.all([loadSites(), loadTenants()]);
    } catch (caught) { setModalError(caught instanceof Error ? caught.message : "Amal bajarilmadi."); }
    finally { setBusy(false); }
  }
  async function confirmAction() {
    if (!selected || !modal) return;
    setBusy(true); setNotice(""); setModalError("");
    try {
      if (modal === "rotate") {
        const result = await apiRequest<{ agentToken: string }>(`/platform/sites/${selected.id}/rotate-token`, { method: "POST" });
        setProvisioned({ site: selected, agentToken: result.agentToken }); setNotice("Yangi token yaratildi. Uni serverga o'rnating.");
      } else if (modal === "toggle") {
        await apiRequest(`/platform/sites/${selected.id}`, { method: "PATCH", body: JSON.stringify({ isActive: !selected.isActive }) });
        setNotice(selected.isActive ? "Kuzatuv to'xtatildi." : "Kuzatuv yoqildi."); setModal(null);
      }
      await loadSites();
    } catch (caught) { setModalError(caught instanceof Error ? caught.message : "Amal bajarilmadi."); }
    finally { setBusy(false); }
  }


  function closeTenantLifecycle() {
    if (tenantLifecycleBusy) return;
    lifecycleRequestId.current += 1;
    setTenantLifecycleLoading(false);
    setTenantLifecycleTarget(null);
    setTenantLifecyclePreview(null);
    setTenantLifecycleConfirmation("");
    setTenantLifecycleReason("");
    setTenantLifecycleError("");
  }

  async function prepareTenantLifecycle(tenant: TenantRegistryEntry, action: TenantLifecycleAction) {
    const requestId = ++lifecycleRequestId.current;
    setTenantLifecycleTarget({ tenant, action });
    setTenantLifecyclePreview(null);
    setTenantLifecycleConfirmation("");
    setTenantLifecycleReason("");
    setTenantLifecycleError("");
    setTenantLifecycleLoading(true);
    try {
      const preview = await apiRequest<TenantLifecyclePreview>(
        `/platform/tenants/${encodeURIComponent(tenant.id)}/archive-preview`,
      );
      if (lifecycleRequestId.current === requestId && preview.tenant.id === tenant.id) setTenantLifecyclePreview(preview);
    } catch (caught) {
      if (lifecycleRequestId.current === requestId) setTenantLifecycleError(caught instanceof Error ? caught.message : "Restoran holatini yuklab bo'lmadi.");
    } finally {
      if (lifecycleRequestId.current === requestId) setTenantLifecycleLoading(false);
    }
  }

  async function submitTenantLifecycle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = tenantLifecycleTarget;
    const preview = tenantLifecyclePreview;
    if (!target || !preview || preview.tenant.id !== target.tenant.id || tenantLifecycleLoading || tenantLifecycleBusy) return;
    setTenantLifecycleBusy(true);
    setTenantLifecycleError("");
    try {
      const response = await apiRequest<{ status: TenantRegistryEntry["status"] }>(
        `/platform/tenants/${encodeURIComponent(target.tenant.id)}/${target.action}`,
        {
          method: "POST",
          body: JSON.stringify({
            confirmationCode: tenantLifecycleConfirmation.trim(),
            reason: tenantLifecycleReason.trim(),
          }),
        },
      );
      if (target.action === "archive") {
        setNotice(`${target.tenant.name} arxivlandi. Ma'lumotlar saqlandi va tiklash mumkin.`);
        if (setupTenantId === target.tenant.id) setSetupTenantId("");
        if (domainTenantId === target.tenant.id) {
          setDomainTenantId("");
          setDomainChallenge(null);
        }
        if (membershipTenantId === target.tenant.id) {
          setMembershipTenantId("");
          setTenantMemberships([]);
          setTenantRoleOptions([]);
        }
      } else {
        setNotice(`${target.tenant.name} ${response.status} holatida tiklandi.`);
      }
      setTenantLifecycleTarget(null);
      setTenantLifecyclePreview(null);
      setTenantLifecycleConfirmation("");
      setTenantLifecycleReason("");
      await Promise.all([loadTenants(), loadSites()]);
    } catch (caught) {
      setTenantLifecycleError(caught instanceof Error ? caught.message : "Restoran holatini o'zgartirib bo'lmadi.");
    } finally {
      setTenantLifecycleBusy(false);
    }
  }

  async function submitTenantBranchCreation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const tenant = tenants.find(item => item.id === branchCreateTenantId);
    if (!tenant || tenant.status !== "PROVISIONING") {
      setBranchCreateError("Filialni faqat tayyorlanayotgan restoranga qo'shish mumkin.");
      return;
    }
    setBranchCreateBusy(true);
    setBranchCreateError("");
    setNotice("");
    try {
      await apiRequest(`/platform/tenants/${encodeURIComponent(tenant.id)}/branches`, {
        method: "POST",
        body: JSON.stringify({
          code: branchCreateCode.trim(),
          name: branchCreateName.trim(),
          address: branchCreateAddress.trim() || undefined,
          phone: canonicalUzPhone(branchCreatePhone) ?? (branchCreatePhone.trim() || undefined),
        }),
      });
      setBranchCreateTenantId("");
      setNotice(`"${tenant.name}" uchun filial tayyorlandi. U faolsiz va buyurtma qabul qilmaydi.`);
      await loadTenants();
    } catch (caught) {
      setBranchCreateError(caught instanceof Error ? caught.message : "Filial yaratilmadi.");
    } finally {
      setBranchCreateBusy(false);
    }
  }

  async function submitTenantDomain(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const tenant = domainTenant;
    if (!tenant) return;
    setDomainBusy(true); setDomainError(""); setNotice("");
    try {
      const result = await apiRequest<{ domain: { id: string; hostname: string }; dnsRecord: { name: string; value: string } }>(`/platform/tenants/${tenant.id}/domains`, { method: "POST", body: JSON.stringify({ hostname: domainHostname.trim() }) });
      setDomainChallenge({ tenantId: tenant.id, domainId: result.domain.id, hostname: result.domain.hostname, ...result.dnsRecord });
      setDomainHostname(""); setNotice("TXT tekshiruv kodi yaratildi. Uni DNS'ga qo'ying; kod shu oynada ko'rinadi.");
      await loadTenants();
    } catch (caught) { setDomainError(caught instanceof Error ? caught.message : "Domenni qo'shib bo'lmadi."); }
    finally { setDomainBusy(false); }
  }

  async function verifyTenantDomain(domainId: string) {
    const tenant = domainTenant;
    if (!tenant) return;
    setDomainBusy(true); setDomainError(""); setNotice("");
    try {
      const result = await apiRequest<{ verified: boolean }>(`/platform/tenants/${tenant.id}/domains/${domainId}/verify`, { method: "POST" });
      await loadTenants();
      if (result.verified) { setDomainChallenge(null); setNotice("DNS domeni tasdiqlandi. Bu amal sayt routingini yoki restoran holatini o'zgartirmaydi."); }
      else setDomainError("TXT yozuvi topilmadi yoki kodi mos emas. DNS tarqalishini kutib qayta tekshiring.");
    } catch (caught) { setDomainError(caught instanceof Error ? caught.message : "DNS tekshiruvi bajarilmadi."); }
    finally { setDomainBusy(false); }
  }

  async function rotateTenantDomain(domain: TenantRegistryEntry["domains"][number]) {
    const tenant = domainTenant;
    if (!tenant || !window.confirm(`${domain.hostname} uchun DNS tasdiqlash kodini yangilaysizmi? Eski kod darhol bekor bo'ladi.`)) return;
    setDomainBusy(true); setDomainError(""); setNotice("");
    try {
      const result = await apiRequest<{ dnsRecord: { name: string; value: string } }>(`/platform/tenants/${tenant.id}/domains/${domain.id}/rotate-challenge`, { method: "POST" });
      setDomainChallenge({ tenantId: tenant.id, domainId: domain.id, hostname: domain.hostname, ...result.dnsRecord });
      setNotice("Yangi TXT kodi yaratildi. DNS'dagi eski kodni almashtiring.");
      await loadTenants();
    } catch (caught) { setDomainError(caught instanceof Error ? caught.message : "Yangi TXT kodi yaratilmadi."); }
    finally { setDomainBusy(false); }
  }

  async function disableTenantDomain(domain: TenantRegistryEntry["domains"][number]) {
    const tenant = domainTenant;
    if (!tenant || !window.confirm(`${domain.hostname} domenini o'chirasizmi? Bu domen yozuvini faolsizlantiradi, tenantni emas.`)) return;
    setDomainBusy(true); setDomainError(""); setNotice("");
    try {
      await apiRequest(`/platform/tenants/${tenant.id}/domains/${domain.id}/disable`, { method: "POST" });
      if (domainChallenge?.domainId === domain.id) setDomainChallenge(null);
      setNotice("Domen faolsizlantirildi."); await loadTenants();
    } catch (caught) { setDomainError(caught instanceof Error ? caught.message : "Domenni o'chirib bo'lmadi."); }
    finally { setDomainBusy(false); }
  }

  async function copyDomainChallenge() {
    if (!domainChallenge) return;
    try {
      await navigator.clipboard.writeText(`TXT\nName: ${domainChallenge.name}\nValue: ${domainChallenge.value}`);
      setNotice("TXT yozuvi nusxalandi.");
    } catch { setDomainError("Nusxalash uchun brauzer clipboard ruxsati kerak."); }
  }
  // Keep keyboard focus in the currently open modal; return to the trigger.
  // Escape only uses a real enabled close button, never a submit action.
  useEffect(() => {
    let dialog: HTMLElement | null = null;
    let trigger: HTMLElement | null = null;
    let lastOutsideFocus: HTMLElement | null = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const trackFocus = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && !event.target.closest('[role="dialog"]')) lastOutsideFocus = event.target;
    };
    const candidates = () => Array.from(dialog?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
    ) || []).filter(node => node.getClientRects().length > 0);
    const sync = () => {
      const next = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"], [data-mz-drawer-open="true"]')).filter(node=>node.getClientRects().length && getComputedStyle(node).visibility!=="hidden").at(-1) ?? null;
      if (next === dialog) return;
      if (!next) {
        const previous = trigger;
        dialog = null;
        trigger = null;
        if (previous?.isConnected) previous.focus({preventScroll:true});
        return;
      }
      if (!dialog) trigger = lastOutsideFocus;
      dialog = next;
      dialog.tabIndex = -1;
      (candidates()[0] || dialog).focus();
    };
    const key = (event: KeyboardEvent) => {
      if (!dialog) return;
      if (event.key === "Escape") {
        const close = dialog.querySelector<HTMLButtonElement>('button[aria-label="Yopish"]:not(:disabled), button[aria-label="Menyuni yopish"]:not(:disabled)');
        if (close) { event.preventDefault(); close.click(); }
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = candidates();
      const first = focusable[0]; const last = focusable.at(-1);
      if (!first || !last) { event.preventDefault(); dialog.focus(); return; }
      const active = document.activeElement;
      if (!dialog.contains(active) || (!event.shiftKey && active === last) || (event.shiftKey && active === first)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true, attributes:true, attributeFilter:["aria-modal","data-mz-drawer-open","hidden"] });
    document.addEventListener("keydown", key);
    document.addEventListener("focusin", trackFocus);
    sync();
    return () => { observer.disconnect(); document.removeEventListener("keydown", key); document.removeEventListener("focusin", trackFocus); };
  }, []);
  if (!session) return <div className="boot-screen"><span className="brand-mark"><img src="/best-team-logo.webp" alt="" /></span><span>Yuklanmoqda...</span></div>;

  return <div className="shell">
    <aside data-mz-drawer-open={mobileNav ? "true" : undefined} role={mobileNav ? "dialog" : undefined} aria-modal={mobileNav || undefined} aria-label="Asosiy menyu" className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
      <div className="sidebar-head"><Link className="brand" href="/" onClick={() => setMobileNav(false)}><span className="brand-mark"><img src="/best-team-logo.webp" alt="" /></span><span>BestTeam <strong>Control</strong></span></Link><button className="icon-button mobile-only" onClick={() => setMobileNav(false)} aria-label="Menyuni yopish"><X size={19} /></button></div>
      <nav aria-label="Asosiy menyu">
        <p className="nav-caption">Boshqaruv</p>
        <Link className={`nav-link ${view === "overview" ? "active" : ""}`} href="/" onClick={() => setMobileNav(false)}><LayoutDashboard size={18} />Umumiy holat</Link>
        <Link className={view === "tenants" ? "nav-link active" : "nav-link"} href="/tenants" onClick={() => setMobileNav(false)}><Globe2 size={18} />Restoranlar<span className="nav-count">{!tenantsLoading && !tenantsError ? navTenantCount ?? "—" : "—"}</span></Link>
        <Link className={`nav-link ${view === "reports" ? "active" : ""}`} href="/reports" onClick={() => setMobileNav(false)}><ChartNoAxesColumnIncreasing size={18} />Hisobotlar</Link>
        <p className="nav-caption nav-group">Nazorat</p>
        <Link className={`nav-link ${view === "restaurants" || view === "detail" ? "active" : ""}`} href="/restaurants" onClick={() => setMobileNav(false)}><Server size={18} />Server monitoringi<span className="nav-count">{monitoringKnown ? sites.length : "—"}</span></Link>
        <Link className={`nav-link ${view === "activity" ? "active" : ""}`} href="/activity" onClick={() => setMobileNav(false)}><Activity size={18} />Hodisalar</Link>
        <Link className={`nav-link ${view === "diagnostics" ? "active" : ""}`} href="/diagnostics" onClick={() => setMobileNav(false)}><AlertTriangle size={18} />Texnik xatolar</Link>
        <p className="nav-caption nav-group">Tarix</p>
        <Link className={`nav-link ${view === "audit" ? "active" : ""}`} href="/audit" onClick={() => setMobileNav(false)}><Clipboard size={18} />Boshqaruv jurnali</Link>
      </nav>
      <div className="sidebar-bottom"><div className="owner-avatar"><img src="/best-team-logo.webp" alt="" /></div><div className="owner-copy"><strong>BestTeam egasi</strong><span>{session.user.email || session.user.phone || "Bosh administrator"}</span></div><button className="icon-button" title="Parolni almashtirish" aria-label="Parolni almashtirish" onClick={() => { setPasswordError(""); setPasswordModalOpen(true); }}><KeyRound size={17} /></button><button className="icon-button" title="Chiqish" aria-label="Chiqish" onClick={async () => { monitoringReturn = null; await logout(); router.replace("/login"); }}><LogOut size={18} /></button></div>
    </aside>
    {mobileNav && <button className="nav-backdrop" aria-label="Menyuni yopish" onClick={() => setMobileNav(false)} />}
    <main className="main-area">
      <header className="topbar"><button className="icon-button mobile-only" aria-label="Menyuni ochish" onClick={() => setMobileNav(true)}><Menu size={21} /></button><div className="breadcrumb">BestTeam <span>/</span> {view === "overview" ? "Umumiy holat" : view === "restaurants" ? "Server monitoringi" : view === "tenants" ? "Tenant reyestri" : view === "activity" ? "Hodisalar" : view === "diagnostics" ? "Texnik xatolar" : view === "audit" ? "Boshqaruv jurnali" : view === "reports" ? "Hisobotlar" : selected?.name || "Restoran"}</div><div className="topbar-actions"><button type="button" className="live-label" aria-label="Server holati" onClick={() => router.push("/diagnostics")} title={platformHealthError ? platformHealthError : `Ma'lumotlar bazasi: ${platformHealth?.database.status || "tekshirilmoqda"}; Redis: ${platformHealth?.redis || "tekshirilmoqda"}`}><span className="live-dot" style={platformHealthError ? { backgroundColor: "#ce4b4b" } : !platformHealth ? { backgroundColor: "#94a3b8" } : platformHealth?.redis === "fallback" ? { backgroundColor: "#d69120" } : undefined} />{platformHealthError ? "Uzildi" : !platformHealth ? "Tekshiruv" : platformHealth.redis === "fallback" ? "Zaxira" : "Onlayn"}</button><button className="icon-button" title="Yangilash" aria-label="Yangilash" onClick={() => { setLoading(true); void loadSites(); setRefreshVersion(value => value + 1); }}><RefreshCw size={18} /></button></div></header>
      <div className={`content view-${view}`}>
        {notice && <div className="notice" role="status">{notice}<button aria-label="Xabarni yopish" onClick={() => setNotice("")}><X size={16} /></button></div>}
        {error && <div className="alert" role="alert"><AlertTriangle size={18} />{error}<button className="button subtle" onClick={() => void loadSites()}>Qayta urinish</button></div>}
        {view === "overview" && <>
          <div className="page-heading"><div><p className="eyebrow">SERVER VA SAYT NAZORATI</p><h1>Umumiy holat</h1><p className="muted">Ulangan sayt, API va agentlarning monitoringi. {sitesCheckedAt ? `Oxirgi tekshiruv: ${dateLabel(sitesCheckedAt.toISOString())}` : "Ma’lumot kutilmoqda."}</p></div><button className="button primary" onClick={openCreate}><Plus size={17} />Monitoringga ulash</button></div>
          <div className="metrics">
            <Metric icon={<Globe2 size={20} />} label="Kuzatuvdagi loyihalar" value={monitoringKnown ? sites.length : "—"} caption="Monitoring reyestridagi obyektlar" href="/restaurants#site-list" />
            <Metric icon={<ShieldCheck size={20} />} label="Sog'lom" value={monitoringKnown ? healthy : "—"} caption={!monitoringKnown ? "Tekshiruv kutilmoqda" : healthy ? "Barcha xizmatlari sog‘lom" : "Sog‘lom obyekt aniqlanmadi"} tone="healthy" href="/restaurants?filter=healthy#site-list" />
            <Metric icon={<AlertTriangle size={20} />} label="Nosozlik" value={monitoringKnown ? offline : "—"} caption={!monitoringKnown ? "Tekshiruv kutilmoqda" : offline ? "Zudlik bilan tekshirish" : "Jiddiy nosozlik aniqlanmadi"} tone="danger" href="/restaurants?filter=danger#site-list" />
            <Metric icon={<UtensilsCrossed size={20} />} label="Oshxona navbati" value={queueKnown ? queue : "—"} caption={!queueKnown ? "To‘liq ma’lumot kutilmoqda" : queue ? "Jami navbatdagi buyurtmalar" : "Oshxona navbati bo‘sh"} tone="warning" href="/restaurants?filter=queue#site-list" />
          </div>
          <section className="section"><div className="section-head"><div><h2>E'tibor talab qiladi</h2><p className="muted">Sayt, API yoki server bilan bog'liq holatlar</p></div><Link className="text-link" href="/restaurants">Barchasini ko'rish <ArrowRight size={16} /></Link></div>{loading ? <Skeleton /> : error ? <Empty>Monitoring ma’lumotlari yangilanmadi.</Empty> : attention.length ? <div className="attention-list">{attention.slice(0, 5).map(site => <Link className="attention-row" href={`/restaurants/${site.id}`} key={site.id}><span className={`attention-icon tone-${siteStatus(site)}`}><AlertTriangle size={19} /></span><span className="attention-name"><strong>{site.name}</strong><small>{site.productCode}</small></span><Status status={siteStatus(site)} label={statusText(siteStatus(site))} /><span className="row-time">{dateLabel(site.lastHeartbeatAt)}</span><ArrowRight size={17} /></Link>)}</div> : <Empty>Hozircha e'tibor talab qiladigan restoran yo'q.</Empty>}</section>
          <section className="section"><div className="section-head"><div><h2>Monitoringdagi loyihalar</h2><p className="muted">Sayt, API va agent bo'yicha kuzatilayotgan obyektlar</p></div><Link className="text-link" href="/restaurants">Monitoring ro'yxati <ArrowRight size={16} /></Link></div><SiteTable sites={sites.slice(0, 6)} loading={loading} /></section>
          <section className="section"><div className="section-head"><div><h2>So'nggi hodisalar</h2><p className="muted">Barcha restoranlardan kelgan operatsion yozuvlar</p></div><Link className="text-link" href="/activity">Jurnalni ochish <ArrowRight size={16} /></Link></div>{globalError ? <div className="alert">{globalError}</div> : globalLoading ? <Skeleton /> : <GlobalEvents events={globalEvents.slice(0, 6)} />}</section>
        </>}
        {view === "activity" && <>
          <div className="page-heading"><div><p className="eyebrow">OPERATSION JURNAL</p><h1>Hodisalar</h1><p className="muted">Barcha restoranlar va filiallardan kelgan so'nggi o'zgarishlar.</p></div></div>
          <div className="toolbar"><label className="filter-label"><SlidersHorizontal size={17} /><select value={activitySiteId} onChange={event => setActivitySiteId(event.target.value)} aria-label="Restoran bo'yicha filter"><option value="">Barcha restoranlar</option>{sites.map(site => <option value={site.id} key={site.id}>{site.name}</option>)}</select><ChevronDown size={15} /></label><div className="segmented" role="group" aria-label="Hodisalar holati"><button aria-pressed={eventFilter === "all"} onClick={() => setEventFilter("all")}>Barchasi</button><button aria-pressed={eventFilter === "open"} onClick={() => setEventFilter("open")}>Ochiq</button><button aria-pressed={eventFilter === "acknowledged"} onClick={() => setEventFilter("acknowledged")}>Ko'rib chiqilgan</button></div><span className="result-count">{visibleGlobalEvents.length} ta hodisa</span></div>
          {globalError ? <div className="alert">{globalError}</div> : globalLoading ? <Skeleton /> : <GlobalEvents events={visibleGlobalEvents} emptyText={eventFilter === "open" ? "Ochiq hodisalar topilmadi." : "Hodisalar hali qayd etilmagan."} onAcknowledge={event => void acknowledgeEvent(event)} acknowledgingId={acknowledgingId} />}
        </>}
        {view === "diagnostics" && <>
          <div className="page-heading">
            <div><p className="eyebrow">30 KUNLIK TEXNIK JURNAL</p><h1>Texnik xatolar</h1><p className="muted">Faqat oldindan belgilangan xato kodlari saqlanadi; xom log va maxfiy ma'lumotlar uzatilmaydi.</p></div>
            <button className="button subtle" aria-label="Diagnostikani qayta yuklash" title="Diagnostikani qayta yuklash" onClick={() => setDiagnosticsRefresh(value => value + 1)} disabled={diagnosticsLoading}><RefreshCw size={16} />Yangilash</button>
          </div>
          <div className="toolbar">
            <OwnerSearch className="search diagnostic-search" value={diagnosticsQuery} onChange={setDiagnosticsQuery} label="Xato kodi, restoran yoki xizmat bo'yicha qidirish" />
            <label className="filter-label"><SlidersHorizontal size={17} /><select value={diagnosticsSiteId} onChange={event => setDiagnosticsSiteId(event.target.value)} aria-label="Restoran bo'yicha filtr"><option value="">Barcha restoranlar</option>{sites.map(site => <option value={site.id} key={site.id}>{site.name}</option>)}</select><ChevronDown size={15} /></label>
            <label className="filter-label"><select value={diagnosticsSeverity} onChange={event => setDiagnosticsSeverity(event.target.value as typeof diagnosticsSeverity)} aria-label="Xato darajasi"><option value="all">Barcha darajalar</option><option value="error">Xatolar</option><option value="warning">Ogohlantirishlar</option></select><ChevronDown size={15} /></label>
            <label className="filter-label"><select value={diagnosticsService} onChange={event => setDiagnosticsService(event.target.value as typeof diagnosticsService)} aria-label="Xizmat bo'yicha filtr"><option value="all">Barcha xizmatlar</option><option value="control_plane">Markaziy aloqa</option><option value="backend">Restoran backendi</option><option value="database">Ma'lumotlar bazasi</option><option value="redis">Redis</option></select><ChevronDown size={15} /></label>
            <span className="result-count">{filteredDiagnostics.length} / {diagnostics.length} ta yozuv</span>
            {hasDiagnosticsFilters && <button className="button subtle" onClick={() => { setDiagnosticsQuery(""); setDiagnosticsSiteId(""); setDiagnosticsSeverity("all"); setDiagnosticsService("all"); }}><X size={15} />Filtrlarni tozalash</button>}
          </div>
          {diagnosticsError ? <div className="alert" role="alert"><AlertTriangle size={18} />{diagnosticsError}<button className="button subtle" onClick={() => setDiagnosticsRefresh(value => value + 1)}>Qayta urinish</button></div>
            : diagnosticsLoading ? <Skeleton />
              : filteredDiagnostics.length ? <div className="events-list">{filteredDiagnostics.map(item => <div className="event-row" key={item.id}><span className={`event-dot ${item.severity === "error" ? "tone-danger" : "tone-warning"}`} /><span><strong>{item.code === "LOCAL_HEARTBEAT_BUILD_FAILED" ? "Restoran holatini yig'ishda xato" : item.code === "CONTROL_PLANE_REJECTED_HEARTBEAT" ? "Markaziy panel heartbeatni qabul qilmadi" : "Markaziy panelga ulanish uzildi"}</strong><small>{item.site.name} · {item.service === "control_plane" ? "Markaziy aloqa" : item.service === "backend" ? "Restoran backendi" : item.service === "database" ? "Ma'lumotlar bazasi" : "Redis"}</small><small className="diagnostic-code">{item.code}</small><small>{item.severity === "error" ? "Xato" : "Ogohlantirish"} · Qabul qilindi: {dateLabel(item.receivedAt)}</small></span><time>{dateLabel(item.occurredAt)}</time></div>)}</div>
              : <Empty>{hasDiagnosticsFilters ? "Filtrlarga mos diagnostika topilmadi." : "So'nggi 30 kunda texnik xato qayd etilmagan."}</Empty>}
        </>}
        {view === "audit" && <>
          <div className="page-heading"><div><p className="eyebrow">EGASI AMALLARI</p><h1>Boshqaruv jurnali</h1><p className="muted">Restoran sozlamalari va alertlar bo'yicha bajarilgan amallar.</p></div></div>
          <div className="audit-toolbar"><OwnerSearch className="search-field" value={auditQuery} onChange={value => { setAuditOffset(0); setAuditQuery(value); }} label="Amal yoki egasi bo'yicha qidirish" /><span className="result-count">{auditLoading ? "Qidirilmoqda…" : auditError ? "Natija yuklanmadi" : auditEntries.length + " ta yozuv"}</span></div>
          {auditError ? <div className="alert" role="alert">{auditError}<button className="button subtle" onClick={() => setAuditRetry(value => value + 1)}>Qayta urinish</button></div> : auditLoading ? <Skeleton /> : auditEntries.length ? <div className="audit-list">{auditEntries.map(entry => <article className="audit-row" key={entry.id}><span className="audit-icon"><Clipboard size={17} /></span><div className="audit-copy"><strong>{auditLabels[entry.action] || entry.action}</strong><span>{entry.user?.displayName || entry.user?.email || entry.user?.phone || "Hisob o'chirilgan"}</span><small>{auditSummary(entry)}</small></div><time>{dateLabel(entry.createdAt)}</time></article>)}</div> : <Empty>{auditQuery ? "Qidiruvga mos yozuv topilmadi." : "Boshqaruv amallari hali qayd etilmagan."}</Empty>}
          <div className="audit-pagination"><button className="button subtle" onClick={() => setAuditOffset(value => Math.max(0, value - 50))} disabled={auditOffset === 0 || auditLoading}>Oldingi</button><span>{auditEntries.length ? `${auditOffset + 1}–${auditOffset + auditEntries.length}` : "0 ta"}</span><button className="button subtle" onClick={() => setAuditOffset(value => value + 50)} disabled={!auditHasNext || auditLoading}>Keyingisi</button></div>
        </>}
        {view === "reports" && <>
          <div className="page-heading"><div><p className="eyebrow">RESTORANLAR TAHLILI</p><h1>Hisobotlar</h1><p className="muted">Restoranlardan kelgan yig'ma natijalar. Shaxsiy mijoz ma'lumotlari ko'rsatilmaydi.</p></div><div className="heading-actions"><label className="filter-label"><SlidersHorizontal size={17} /><select value={reportDays} onChange={event => setReportDays(Number(event.target.value) as 7 | 14)} aria-label="Hisobot davri"><option value={7}>7 kun</option><option value={14}>14 kun</option></select><ChevronDown size={15} /></label><button className="button subtle" onClick={() => { if (reports && reports.complete && Date.now() - new Date(reports.generatedAt).valueOf() < 180_000) downloadReportCsv(reports); else setRefreshVersion(value => value + 1); }} disabled={!reportExportReady}><Download size={16} />CSV yuklab olish</button></div></div>
          {reportsError && <div className="alert" role="alert">{reportsError}</div>}
          {reportsCurrent && reports && !reports.complete && <div className="alert" role="status">Hisobot to‘liq emas. Eskirgan, bog‘lanmagan yoki tekshirilmagan restoran ma’lumotlari jamlanmadi. CSV faqat to‘liq hisobot uchun ochiladi.</div>}
          {reportsLoading && !reportsCurrent ? <Skeleton /> : <>
            <div className="metrics"><Metric icon={<UtensilsCrossed size={20} />} label="Yopilgan buyurtma" value={reportsCurrent && reports?.available ? reportTotals?.completedOrders ?? 0 : "—"} caption={`${reportDays} kun bo'yicha`} tone="healthy" /><Metric icon={<Activity size={20} />} label="Buyurtma summasi" value={reportsCurrent && reports?.available ? moneyLabel(reportTotals?.completedOrderTotal ?? 0) : "—"} caption="Yopilgan buyurtmalar, qaytarishlar ayrilmagan" /><Metric icon={<AlertTriangle size={20} />} label="Bekor qilingan" value={reportsCurrent && reports?.available ? reportTotals?.cancelledOrders ?? 0 : "—"} caption="Tanlangan davrda" tone="warning" /><Metric icon={<Globe2 size={20} />} label="Hisobot yuborgan" value={reportsCurrent ? rankedReportSites.filter(site => site.available).length : "—"} caption={reportsCurrent ? `${rankedReportSites.length} ta faol restoran ichidan` : "Yangilangan hisobot kutilmoqda"} /></div>
            <section className="section"><div className="section-head"><div><h2>Kundalik ko'rsatkichlar</h2><p className="muted">Yopilgan buyurtmalar summasi va soni. Kunlar UTC bo‘yicha.</p></div><span className="section-meta" role="status">{reportsLoading ? "Yangilanmoqda · " : ""}Yangilandi: {dateLabel(reports?.days === reportDays ? reports.generatedAt : undefined)}</span></div>
              {reportsCurrent && reports?.available ? <div className={`report-chart report-chart-${reports.days}`}>{reports.daily.map(day => <div className="report-day" key={day.day}><div className="report-bar-wrap" title={`${day.completedOrders} ta · ${moneyLabel(day.completedOrderTotal)}`}><div className="report-bar" style={{ height: `${Math.max(day.completedOrderTotal > 0 ? 5 : 0, day.completedOrderTotal / reportMax * 100)}%` }} /></div><strong>{day.completedOrders}</strong><span title={day.day}>{day.day.slice(8)}</span></div>)}</div> : <Empty>Hali hisobot raqamlari kelmagan. Restoran serverida BestTeam agenti ulangan bo'lishi kerak.</Empty>}
            </section>
            <section className="section"><div className="section-head"><div><h2>Restoranlar kesimida</h2><p className="muted">Davr bo'yicha yig'ma tahlil; yangi heartbeat kelmasa ma'lumot eskirgan deb belgilanadi.</p></div></div>{reportsCurrent && rankedReportSites.length ? <div className="table-wrap report-table"><table><thead><tr><th>Restoran</th><th>Yopilgan buyurtma</th><th>Bekor</th><th>Buyurtma summasi</th><th>Agent holati</th><th>So'nggi aloqa</th></tr></thead><tbody>{rankedReportSites.map(site => <tr key={site.siteId}><td className="strong-cell">{site.name}<small className="report-product">{site.productCode}</small></td><td>{site.available ? site.completedOrders : "—"}</td><td>{site.available ? site.cancelledOrders : "—"}</td><td>{site.available ? moneyLabel(site.completedOrderTotal) : "—"}</td><td><Status status={site.available ? "ONLINE" : "UNKNOWN"} label={site.available ? "Yangilangan" : site.stale ? "Ma’lumot eskirgan" : site.excludedReason === "DUPLICATE" ? "Boshqa agentda jamlangan" : "Hisobot tasdiqlanmagan"} /></td><td>{dateLabel(site.lastHeartbeatAt)}</td></tr>)}</tbody></table></div> : <Empty>Restoranlar hali ulanmagan.</Empty>}</section>
          </>}
        </>}
        {view === "tenants" && <>
          <div className="page-heading"><div><p className="eyebrow">ASOSIY MA’LUMOTLAR BAZASI</p><h1>Restoran tenantlari</h1><p className="muted">Haqiqiy tenantlar, filiallar, domenlar va kuzatuvga ulangan saytlar.</p></div><div className="heading-actions"><button className="button primary" onClick={() => setTenantCreateOpen(true)}><Plus size={16} />Yangi restoran</button></div></div>
          <details className="tenant-help"><summary><CircleHelp size={16} /> Restoranni qanday ishga tushiramiz?<ChevronDown size={14} /></summary><p>Yangi restoran tayyorlash holatida ochiladi. Ishga tushirish uchun ulanish va izolyatsiya tekshiruvi talab qilinadi.</p></details>
          {tenantsError && <div className="alert" role="alert"><AlertTriangle size={18} />{tenantsError}<button className="button subtle" onClick={() => void loadTenants()}>Qayta urinish</button></div>}
          <div className="metrics">
            <Metric icon={<Globe2 size={20} />} label="Reyestrdagi restoranlar" value={visibleTenantCount} caption={`${archivedTenantCount} ta arxivlangan`} href="#tenant-list" />
            <Metric icon={<ShieldCheck size={20} />} label="Faol" value={activeTenantCount} caption="Faol tenantlar" tone="healthy" href="#tenant-list" />
            <Metric icon={<AlertTriangle size={20} />} label="Domen tekshiruvi" value={pendingDomainCount} caption="DNS tasdig‘i kutilmoqda" tone="warning" href="#tenant-list" />
            <Metric icon={<UtensilsCrossed size={20} />} label="Ochiq filiallar" value={orderReadyBranchCount} caption="Faol va buyurtma qabul qilmoqda" href="#tenant-list" />
          </div>
          <span id="tenant-list" />
          <div className="toolbar"><OwnerSearch className="search" value={tenantQuery} onChange={setTenantQuery} label="Nomi, kodi yoki domen" /><label className="filter-label"><SlidersHorizontal size={17} /><select value={tenantStatus} onChange={event => setTenantStatus(event.target.value as typeof tenantStatus)} aria-label="Tenant holati bo‘yicha filtr"><option value="all">Arxivdan tashqari</option><option value="ACTIVE">Faol</option><option value="PROVISIONING">Tayyorlanmoqda</option><option value="SUSPENDED">To'xtatilgan</option><option value="ARCHIVED">Arxivlangan</option></select><ChevronDown size={15} /></label><span className="result-count">{filteredTenants.length} / {tenants.length} ta tenant</span></div>
          {tenantsLoading && !tenants.length ? <Skeleton /> : tenants.length ? <div className="table-wrap tenant-registry-table"><table><thead><tr><th>Restoran</th><th>Holat</th><th>Filiallar</th><th>Faollik</th><th>Sayt / API</th><th>Domenlar</th><th>Qo‘shilgan</th><th>Boshqaruv</th><th>Amallar</th></tr></thead><tbody>{filteredTenants.length ? filteredTenants.map(tenant => <tr key={tenant.id}>
            <td className="strong-cell">{tenant.name}<small className="report-product">{tenant.code}</small><small className="report-product tenant-registered-date">Qo‘shilgan: {dateLabel(tenant.createdAt)}</small></td>
            <td><Status status={tenant.status === "ACTIVE" ? "ONLINE" : tenant.status === "PROVISIONING" ? "WAITING" : "OFFLINE"} label={{ ACTIVE: "Faol", PROVISIONING: "Tayyorlovda", SUSPENDED: "To‘xtatilgan", ARCHIVED: "Arxivlangan" }[tenant.status]} /></td>
            <td>{tenant.branches.length}<small className="report-product">{tenant.branches.map(branch => `${branch.name}${branch.isActive ? "" : " (faol emas)"}`).join(", ") || "Filial mavjud emas"}</small>{tenant.status === "PROVISIONING" && <button type="button" className="button subtle tenant-domain-open" onClick={() => { setBranchCreateTenantId(tenant.id); setBranchCreateCode(""); setBranchCreateName(""); setBranchCreateAddress(""); setBranchCreatePhone(""); setBranchCreateError(""); }}>Filial qo'shish</button>}</td>
            <td>{tenant.activity ? <><strong>{tenant.activity.openOrders} ochiq buyurtma</strong><small className="report-product">{tenant.activity.onlineDevices} onlayn / {tenant.activity.offlineDevices} oflayn qurilma</small><small className="report-product">{tenant.activity.acceptingOrdersBranches} filial buyurtma qabul qilmoqda</small></> : <span className="muted">Faollik yuborilmagan</span>}</td>
            <td>{tenant.platformSites.length ? tenant.platformSites.map(site => <div key={site.id} className="tenant-monitor-site"><Link className="text-link" href={`/restaurants/${site.id}`}>{site.name}<ArrowRight size={14} /></Link><small className="report-product">{site.productCode}</small><div className="tenant-monitor-service"><span>Sayt</span><Status status={site.isActive ? site.website.status : "DISABLED"} label={site.isActive ? monitoringProbeText(site.website.status) : "Kuzatuv o‘chiq"} /></div><div className="tenant-monitor-service"><span>API</span><Status status={site.isActive ? site.api.status : "DISABLED"} label={site.isActive ? monitoringProbeText(site.api.status) : "Kuzatuv o‘chiq"} /></div><div className="tenant-monitor-service"><span>Agent</span><Status status={site.agentStatus} label={{ ONLINE: "Ulangan", DEGRADED: "Muammo bor", OFFLINE: "Ulanmagan", WAITING: "Kutilmoqda", DISABLED: "Kuzatuv o‘chiq" }[site.agentStatus]} /></div></div>) : <span className="muted">Monitoring ulanmagan</span>}</td>
            <td>{tenant.domains.length ? tenant.domains.map(domain => <div key={domain.id} className="service-line"><span>{domain.hostname}</span><Status status={domain.status === "VERIFIED" ? "ONLINE" : domain.status === "PENDING" ? "WAITING" : "OFFLINE"} label={{ VERIFIED: "Tasdiqlangan", PENDING: "Kutilmoqda", DISABLED: "O‘chirilgan" }[domain.status]} /></div>) : "Domen ulanmagan"}<button type="button" className="button subtle tenant-domain-open" onClick={() => { const nextTenantId = domainTenantId === tenant.id ? "" : tenant.id; setDomainTenantId(nextTenantId); setDomainChallenge(current => current?.tenantId === nextTenantId ? current : null); setDomainError(""); setDomainHostname(""); }}>{domainTenantId === tenant.id ? "Yopish" : "Domenlarni boshqarish"}</button></td>
            <td>{dateLabel(tenant.createdAt)}</td><td><button type="button" className="button subtle tenant-domain-open" aria-expanded={setupTenantId === tenant.id} onClick={() => {
              const target = setupTenantId === tenant.id ? "" : tenant.id;
              setSetupTenantId(target);
              if (target) requestAnimationFrame(() => document.getElementById("tenant-workspace")?.scrollIntoView({ block:"start" }));
            }}>{setupTenantId === tenant.id ? "Yopish" : "Boshqarish"}</button></td><td><details className="tenant-secondary"><summary className="button subtle">Amallar<ChevronDown size={14} /></summary><button type="button" className="button subtle tenant-domain-open" onClick={() => void prepareTenantLifecycle(tenant, tenant.status === "ARCHIVED" ? "restore" : "archive")}><>{tenant.status === "ARCHIVED" ? <RotateCcw size={14} /> : <Archive size={14} />}{tenant.status === "ARCHIVED" ? "Tiklash" : "Arxivlash"}</></button></details></td>
          </tr>) : <tr><td colSpan={9} className="muted">Qidiruvga mos tenant topilmadi.</td></tr>}</tbody></table></div> : <Empty>Tenant yozuvi topilmadi.</Empty>}
          {setupTenant && <section id="tenant-workspace" className="section tenant-onboarding-panel">
            <div className="section-head"><div><h2>{setupTenant.name} · onboarding</h2><p className="muted">Har bir qadam haqiqiy reyestr holatidan hisoblanadi. Tayyor bo'lmagan integratsiya yashirilmaydi.</p></div><button className="icon-button" type="button" aria-label="Onboardingni yopish" onClick={() => setSetupTenantId("")}><X size={18} /></button></div>
            <div className="tenant-setup-steps">
              <div className="tenant-setup-row"><span className="tenant-setup-icon"><ShieldCheck size={16} /></span><div><strong>Foydalanuvchi a'zoliklari</strong><p>Restoran xodimlarini biriktiring, rollarini va kirish holatini boshqaring.</p></div><button className="button subtle" type="button" aria-expanded={membershipTenantId === setupTenant.id} onClick={() => toggleTenantMemberships(setupTenant.id)}>{membershipTenantId === setupTenant.id ? "A'zolarni yopish" : "A'zolarni boshqarish"}</button></div>
              <div className="tenant-setup-row"><span className={setupTenant.branches.length ? "tenant-setup-icon ready" : "tenant-setup-icon pending"}>{setupTenant.branches.length ? <Check size={16} /> : <AlertTriangle size={16} />}</span><div><strong>Birinchi filial</strong><p>{setupTenant.branches.length ? `${setupTenant.branches.length} ta filial ro'yxatda; yangi filial savdo yoqilmagan holatda.` : "Filial hali qo'shilmagan."}</p></div>{setupTenant.status === "PROVISIONING" && <button className="button subtle" type="button" onClick={() => { setBranchCreateTenantId(setupTenant.id); setBranchCreateCode(""); setBranchCreateName(""); setBranchCreateAddress(""); setBranchCreatePhone(""); setBranchCreateError(""); }}>Filial qo'shish</button>}</div>
              <div className="tenant-setup-row"><span className={setupVerifiedDomains ? "tenant-setup-icon ready" : "tenant-setup-icon pending"}>{setupVerifiedDomains ? <Check size={16} /> : <AlertTriangle size={16} />}</span><div><strong>Domen egaligi</strong><p>{setupVerifiedDomains ? `${setupVerifiedDomains} ta domen DNS TXT orqali tasdiqlangan.` : "Tasdiqlangan domen topilmadi; TXT tekshiruvi hali o'tmagan."}</p></div><button className="button subtle" type="button" onClick={() => { setDomainTenantId(setupTenant.id); setDomainError(""); setDomainHostname(""); setDomainChallenge(current => current?.tenantId === setupTenant.id ? current : null); }}>Domenlarni boshqarish</button></div>
              <div className="tenant-setup-row"><span className={setupTenant.platformSites.length ? "tenant-setup-icon ready" : "tenant-setup-icon pending"}>{setupTenant.platformSites.length ? <Check size={16} /> : <AlertTriangle size={16} />}</span><div><strong>Monitoringga ulash</strong><p>{setupTenant.platformSites.length ? `${setupTenant.platformSites.length} ta sayt/API monitoring yozuvi bog'langan.` : "Sayt va API monitoringi hali tenantga ulanmagan."}</p></div><Link className="button subtle" href="/restaurants">Restoran monitoringi</Link></div>
              <div className="tenant-setup-row"><span className={setupMonitoringHealthy ? "tenant-setup-icon ready" : "tenant-setup-icon pending"}>{setupMonitoringHealthy ? <Check size={16} /> : <AlertTriangle size={16} />}</span><div><strong>Ulanishlar sog'lom</strong><p>{setupMonitoringHealthy ? "Sayt, API va monitoring agenti onlayn." : "Sayt, API va agentning barchasi onlayn ekanligi hali tasdiqlanmagan."}</p></div></div>
              <div className="tenant-setup-row"><span className="tenant-setup-icon blocked"><ShieldCheck size={16} /></span><div><strong>Tenant xavfsizlik darvozasi</strong><p>{setupTenant.status === "ACTIVE" ? "Mavjud aktiv restoran ishlashda davom etadi; yangi tenantlarni faollashtirish A/B izolyatsiya testi o'tmaguncha yopiq." : "A/B tenant izolyatsiyasi va trusted-domain routing yakunlanmagan. Faollashtirish mavjud emas."}</p></div><Status status="WAITING" label="Faollashtirish yopiq" /></div>
            </div>
          </section>}
          {setupTenant && <TenantFeatureEditor key={setupTenant.id} tenantId={setupTenant.id} readOnly={setupTenant.status === "ARCHIVED"} />}
          {membershipTenant && <section className="section tenant-membership-panel">
            <div className="section-head"><div><h2>{membershipTenant.name} · xodimlar va a'zoliklar</h2><p className="muted">Restoran bo'yicha alohida kirish, rol va a'zolik holati.</p></div><button type="button" className="icon-button" aria-label="A'zolik boshqaruvini yopish" onClick={() => toggleTenantMemberships(membershipTenant.id)}><X size={18} /></button></div>
            <p className="muted">Faqat mavjud faol foydalanuvchi hisobini login, email yoki telefon orqali biriktiradi. Bu yerda yangi hisob yoki parol yaratilmaydi; filial roli uchun foydalanuvchi tanlangan filialning faol xodimi bo'lishi kerak.</p>
            {membershipError && <div className="alert" role="alert"><AlertTriangle size={17} />{membershipError}<button type="button" className="button subtle" onClick={() => void loadTenantMemberships(membershipTenant.id)}>Qayta urinish</button></div>}
            <form className="tenant-membership-create" onSubmit={submitTenantMembership}>
              <label>Login, email yoki telefon<input value={membershipIdentifier} onChange={event => setMembershipIdentifier(event.target.value)} autoCapitalize="none" autoCorrect="off" required maxLength={254} placeholder="xodim@example.uz yoki +998..." /></label>
              <RolePicker idPrefix="new-tenant-member" roles={tenantRoleOptions} selectedCodes={membershipRoleCodes} onChange={setMembershipRoleCodes} />
              {needsBranchRole(membershipRoleCodes, tenantRoleOptions) && <label>Filial<select value={membershipBranchId} onChange={event => setMembershipBranchId(event.target.value)} required><option value="">Filialni tanlang</option>{membershipTenant.branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}{branch.isActive ? "" : " · faol emas"}</option>)}</select></label>}
              <button className="button primary" type="submit" disabled={membershipBusy !== "" || !membershipRoleCodes.length || !["PROVISIONING", "ACTIVE"].includes(membershipTenant.status) || (needsBranchRole(membershipRoleCodes, tenantRoleOptions) && !membershipBranchId)}><Plus size={16} />{membershipBusy === "create" ? "Biriktirilmoqda..." : "A'zoni biriktirish"}</button>
            </form>
            {membershipsLoading ? <Skeleton /> : tenantMemberships.length ? <div className="table-wrap"><table><thead><tr><th>Foydalanuvchi</th><th>Filial</th><th>Rollar</th><th>Holat</th><th>Amallar</th></tr></thead><tbody>{tenantMemberships.map(membership => <tr key={membership.id}>
              <td className="strong-cell">{membership.user.displayName || membership.user.email || membership.user.phone || membership.user.id}<small className="report-product">{membership.user.email || membership.user.phone || membership.user.id}</small></td>
              <td>{membership.branch?.name || "Restoran bo'yicha"}</td><td>{membership.roles.map(item => item.role.name).join(", ") || "Rol berilmagan"}</td>
              <td><Status status={membership.status === "ACTIVE" && membership.user.isActive ? "ONLINE" : "OFFLINE"} label={!membership.user.isActive ? "Hisob o'chirilgan" : membership.status === "ACTIVE" ? "Faol" : "To'xtatilgan"} /></td>
              <td><div className="tenant-membership-actions"><button type="button" className="button subtle" onClick={() => { setEditingMembershipId(current => current === membership.id ? "" : membership.id); setEditingRoleCodes(membership.roles.map(item => item.role.code)); setEditingBranchId(membership.branchId || ""); }} aria-expanded={editingMembershipId === membership.id}>Rollar</button><button type="button" className={membership.status === "ACTIVE" ? "button danger" : "button subtle"} disabled={membershipBusy !== ""} onClick={() => void updateTenantMembershipStatus(membership)}>{membershipBusy === membership.id ? "Saqlanmoqda..." : membership.status === "ACTIVE" ? "To'xtatish" : "Faollashtirish"}</button></div></td>
            </tr>)}</tbody></table></div> : <Empty>Bu restoranga hali a'zo biriktirilmagan.</Empty>}
            {editingMembership && <form className="tenant-membership-edit" onSubmit={event => void submitTenantMembershipRoles(event, editingMembership)}>
              <div><strong>{editingMembership.user.displayName || editingMembership.user.email || editingMembership.user.phone}</strong><p className="muted">Restoran rollarini almashtiring. Yangi ruxsatlar keyingi so'rovdan kuchga kiradi.</p></div>
              <RolePicker idPrefix={`edit-tenant-member-${editingMembership.id}`} roles={tenantRoleOptions} selectedCodes={editingRoleCodes} onChange={setEditingRoleCodes} />
              {needsBranchRole(editingRoleCodes, tenantRoleOptions) && <label>Filial<select value={editingBranchId} onChange={event => setEditingBranchId(event.target.value)} required><option value="">Filialni tanlang</option>{membershipTenant.branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}{branch.isActive ? "" : " · faol emas"}</option>)}</select></label>}
              <div className="tenant-membership-actions"><button type="button" className="button subtle" onClick={() => setEditingMembershipId("")}>Bekor qilish</button><button className="button primary" type="submit" disabled={membershipBusy !== "" || !editingRoleCodes.length || (needsBranchRole(editingRoleCodes, tenantRoleOptions) && !editingBranchId)}><Check size={16} />{membershipBusy === editingMembership.id ? "Saqlanmoqda..." : "Rollarni saqlash"}</button></div>
            </form>}
          </section>}
          <p className="muted">Monitoring sayti restoran bilan bog‘lanadi. Buyurtma va filial ko‘rsatkichlari faqat agentning restoran kesimi tasdiqlanganda ko‘rsatiladi.</p>
          {domainTenant && <section className="section tenant-domain-panel">
            <div className="section-head"><div><h2>{domainTenant.name} · Domen boshqaruvi</h2><p className="muted">Domenni DNS TXT bilan tasdiqlang. Bu yozuv routing, TLS yoki restoran holatini o‘zgartirmaydi.</p></div></div>
            {domainError && <div className="alert" role="alert"><AlertTriangle size={17} />{domainError}</div>}
            <form className="tenant-domain-form form-stack" onSubmit={submitTenantDomain}>
              <label>Restoran domeni<input value={domainHostname} onChange={event => setDomainHostname(event.target.value)} placeholder="mazettofood.uz" autoCapitalize="none" autoCorrect="off" required /></label>
              <button className="button primary" type="submit" disabled={domainBusy || !domainHostname.trim()}><Plus size={16} />{domainBusy ? "Ishlanmoqda..." : "Domen qo‘shish"}</button>
            </form>
            {domainChallenge?.tenantId === domainTenant.id && <div className="tenant-domain-challenge" role="status">
              <div><strong>DNS TXT yozuvi · {domainChallenge.hostname}</strong><span>Name: <code>{domainChallenge.name}</code></span><code className="tenant-domain-token">{domainChallenge.value}</code><small>Domen sizga tegishli ekanini tasdiqlash kodi. U trafikni o‘zi yo‘naltirmaydi.</small><small>Cloudflare’da {domainChallenge.hostname} zonasini oching → DNS → Add record. Type: TXT, Name: yuqoridagi Name, Content: kod. Saqlang, DNS tarqalgach “DNS tekshirish”ni bosing. Bu kod Dokploy’ga kiritilmaydi.</small><small>Qiymat faqat shu oynada ko‘rinadi. Yo‘qolsa, yangi TXT kodi yarating.</small></div>
              <button className="button subtle" type="button" onClick={() => void copyDomainChallenge()}><Clipboard size={15} />Nusxalash</button>
            </div>}
            {domainTenant.domains.length ? <div className="table-wrap"><table><thead><tr><th>Domen</th><th>Holat</th><th>Tasdiqlangan</th><th>Amallar</th></tr></thead><tbody>{domainTenant.domains.map(domain => <tr key={domain.id}>
              <td className="strong-cell">{domain.hostname}</td>
              <td><Status status={domain.status === "VERIFIED" ? "ONLINE" : domain.status === "PENDING" ? "WAITING" : "OFFLINE"} label={{ VERIFIED: "Tasdiqlangan", PENDING: "DNS kutilmoqda", DISABLED: "O‘chirilgan" }[domain.status]} /></td>
              <td>{dateLabel(domain.verifiedAt)}</td>
              <td><div className="tenant-domain-actions">
                {domain.status === "PENDING" && <button className="button subtle" type="button" disabled={domainBusy} onClick={() => void verifyTenantDomain(domain.id)}><Check size={15} />DNS tekshirish</button>}
                <button className="button subtle" type="button" disabled={domainBusy} onClick={() => void rotateTenantDomain(domain)}>{domain.status === "DISABLED" ? "Qayta ulash" : "TXT kodini yangilash"}</button>
                {domain.status !== "DISABLED" && <button className="button danger" type="button" disabled={domainBusy} onClick={() => void disableTenantDomain(domain)}>O‘chirish</button>}
              </div></td>
            </tr>)}</tbody></table></div> : <Empty>Bu tenantga hali domen biriktirilmagan.</Empty>}
          </section>}
        </>}
        {view === "restaurants" && <>

          <div className="page-heading"><div><p className="eyebrow">SAYT VA SERVER NAZORATI</p><h1>Monitoring xizmatlari</h1><p className="muted">Sayt, API va agent kuzatuvini mavjud tenantga bog‘lang; bu restoran statusi yoki alohida ilovalarini o‘zgartirmaydi.</p></div><button className="button primary" onClick={openCreate}><Plus size={17} />Monitoringga ulash</button></div>
          <div className="toolbar" id="site-list"><OwnerSearch className="search" value={query} onChange={setQuery} label="Nomi yoki loyiha bo'yicha qidirish" /><label className="filter-label"><SlidersHorizontal size={17} /><select value={filter} onChange={event => setFilter(event.target.value)} aria-label="Holat bo'yicha filter"><option value="all">Barcha holatlar</option><option value="healthy">Sog'lom</option><option value="warning">E'tibor kerak</option><option value="danger">Nosozlik</option><option value="neutral">Kuzatuv o'chiq</option><option value="queue">Oshxona navbati bor</option></select><ChevronDown size={15} /></label><span className="result-count">{filtered.length} ta restoran</span></div>
          <SiteTable sites={filtered} loading={loading} onOpen={rememberMonitoringRow} />
        </>}
        {view === "detail" && selected && <>
          <Link className="back-link" href="/restaurants"><ArrowLeft size={17} /> Restoranlar</Link>
          <div className="page-heading detail-heading"><div><p className="eyebrow">{selected.productCode} / {selected.siteKey}</p><h1>{selected.name}</h1><div className="detail-sub"><Status status={siteStatus(selected)} label={statusText(siteStatus(selected))} /><span>So'nggi aloqa: {dateLabel(selected.lastHeartbeatAt)}</span></div></div><div className="heading-actions"><a className="button subtle" href={selected.websiteUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} /> Saytni ochish</a><button className="button subtle" onClick={() => void copyDiagnostics(selected)}><Clipboard size={16} /> Tashxis nusxalash</button><button className="button subtle" onClick={() => openEdit(selected)}><Settings2 size={16} /> Sozlamalar</button></div></div>
          <div className="service-grid"><Service title="Veb-sayt" icon={<Globe2 size={20} />} status={selected.website.status} value={probeText(selected.website)} detail={selected.website.error || `Tekshirildi: ${dateLabel(selected.website.checkedAt)}`} /><Service title="API" icon={<Activity size={20} />} status={selected.api.status} value={probeText(selected.api)} detail={selected.api.error || `Tekshirildi: ${dateLabel(selected.api.checkedAt)}`} /><Service title="Server agenti" icon={<Server size={20} />} status={selected.agentStatus} value={selected.agentStatus === "ONLINE" ? "Ulangan" : selected.agentStatus === "OFFLINE" ? "Ulanmagan" : selected.agentStatus === "WAITING" ? "Kutilmoqda" : selected.agentStatus === "DISABLED" ? "O'chirilgan" : "Nosozlik"} detail={`So'nggi aloqa: ${dateLabel(selected.lastHeartbeatAt)}`} /></div>
          {!hasLiveHeartbeat(selected) && selected.heartbeat && <div className="alert" role="status"><AlertTriangle size={18} />Agent ma’lumoti eskirgan yoki restoran kesimi tasdiqlanmagan. Quyidagi holat {dateLabel(selected.lastHeartbeatAt)} vaqtidagi oxirgi xabardan olingan.</div>}
          <section className="section"><div className="section-head"><div><h2>Server xizmatlari</h2><p className="muted">Restoran backendidan kelgan oxirgi ma'lumot</p></div><span className="section-meta">Versiya {selected.heartbeat?.version || "noma'lum"}{selected.heartbeat?.buildId ? " · build " + selected.heartbeat.buildId : ""}</span></div><div className="service-strip">{(["backend", "database", "redis"] as const).map(key => <div className="service-line" key={key}><span>{key === "backend" ? "Backend" : key === "database" ? "Ma'lumotlar bazasi" : "Redis"}</span><Status status={hasLiveHeartbeat(selected) ? selected.heartbeat?.services[key] || "UNKNOWN" : "UNKNOWN"} label={hasLiveHeartbeat(selected) ? selected.heartbeat?.services[key] || "Noma'lum" : "Oxirgi holat noma'lum"} /></div>)}</div></section>
          <section className="section"><div className="section-head"><div><h2>Zaxira nusxa holati</h2><p className="muted">Restoran serveridagi arxiv dalili; tiklash sinovi alohida tekshiriladi.</p></div></div>{selected.heartbeat?.backup ? <div className="backup-summary"><Status status={selected.heartbeat.backup.status === "verified" ? "ONLINE" : selected.heartbeat.backup.status === "not_configured" ? "UNKNOWN" : "DEGRADED"} label={{ verified: "Arxiv tekshirildi", stale: "Arxiv eskirgan", unavailable: "Tekshirib bo'lmadi", not_configured: "Sozlanmagan" }[selected.heartbeat.backup.status]} /><span>{selected.heartbeat.backup.verifiedAt ? `Oxirgi tekshiruv: ${dateLabel(selected.heartbeat.backup.verifiedAt)}` : "Tekshirilgan arxiv dalili topilmadi."}</span><span>{selected.heartbeat.backup.bytes ? `${new Intl.NumberFormat("uz-UZ").format(selected.heartbeat.backup.bytes)} bayt · ${selected.heartbeat.backup.archiveEntries ?? 0} tarkib yozuvi` : "Arxiv hajmi noma'lum"}</span><strong>{selected.heartbeat.backup.restoreTested ? "Tiklash sinovi o'tgan" : "Tiklash sinovi hali o'tkazilmagan"}</strong></div> : <Empty>Restoran agentidan backup holati kelmagan. Agent yangilanishi kerak.</Empty>}</section>
          <section className="section"><div className="section-head"><div><h2>Oshxonalar</h2><p className="muted">So'nggi agent xabaridagi navbat, qurilmalar va mijoz buildlari</p></div><span className="section-meta">{selected.businessDataAvailable ? selected.heartbeat?.kitchens.length ?? "—" : "—"} ta filial</span></div>{selected.heartbeat?.kitchens.length ? <div className="table-wrap kitchen-overview-table"><table><thead><tr><th>Filial</th><th>Holat</th><th>Ochiq buyurtma</th><th>Navbat</th><th>Qurilmalar</th><th>So'nggi faollik</th></tr></thead><tbody>{selected.heartbeat.kitchens.map(kitchen => <tr key={kitchen.branchId}><td className="strong-cell">{kitchen.name}</td><td><Status status={kitchen.status} label={kitchen.status === "OPEN" ? "Ochiq" : "Yopiq"} /></td><td>{kitchen.openOrders}</td><td>{kitchen.kitchenQueue}</td><td>{kitchen.onlineDevices} onlayn / {kitchen.offlineDevices} oflayn{kitchen.deviceVersions?.length ? <div className="device-version-list"><strong>Qurilma buildlari</strong>{kitchen.deviceVersions.map((item, index) => <span key={index}>{deviceTypeLabel(item.deviceType)} · {item.version}: {item.total} ta ({item.online} onlayn, {item.offline} oflayn)</span>)}</div> : null}</td><td>{dateLabel(kitchen.lastActivityAt)}</td></tr>)}</tbody></table></div> : <Empty>Oshxona ma'lumoti hali kelmagan.</Empty>}</section>
          <section className="section"><div className="section-head"><div><h2>Hodisalar jurnali</h2><p className="muted">Server va filiallarda sodir bo'lgan o'zgarishlar</p></div><label className="filter-label"><select value={branchId} onChange={event => { setEventsLoading(true); setBranchId(event.target.value); }} aria-label="Filialni tanlash"><option value="">Barcha filiallar</option>{selected.heartbeat?.kitchens.map(kitchen => <option value={kitchen.branchId} key={kitchen.branchId}>{kitchen.name}</option>)}</select><ChevronDown size={15} /></label></div>{eventsError ? <div className="alert">{eventsError}</div> : eventsLoading ? <Skeleton /> : events.length ? <div className="events-list">{events.map(event => <div className="event-row" key={event.id}><EventMarker code={event.code} /><span><strong>{eventLabels[event.code] || event.code}</strong><small>{event.branchName || "Butun restoran"}</small>{eventRecommendation(event.code) && <small className="event-recommendation">{eventRecommendation(event.code)}</small>}</span><time>{dateLabel(event.occurredAt)}</time></div>)}</div> : <Empty>Hodisalar topilmadi.</Empty>}</section>
          <section className="section settings-section"><div className="section-head"><div><h2>Monitoring sozlamalari</h2><p className="muted">Agent tokeni va kuzatuv holati</p></div></div><div className="setting-row"><div><strong>Agent tokenini yangilash</strong><p className="muted">Eski token darhol bekor bo'ladi. Yangi tokenni restoran serveriga kiriting.</p></div><button className="button subtle" onClick={() => { setProvisioned(null); setModalError(""); setModal("rotate"); }}>Yangilash</button></div><div className="setting-row"><div><strong>Kuzatuv</strong><p className="muted">Restoran ro'yxatda qoladi, avtomatik tekshiruvlar to'xtaydi.</p></div><button className="button subtle" onClick={() => { setModalError(""); setModal("toggle"); }}>{selected.isActive ? "To'xtatish" : "Yoqish"}</button></div></section>
        </>}
        {view === "detail" && !selected && !loading && <Empty>Bu restoran topilmadi. <Link href="/restaurants">Ro'yxatga qaytish</Link></Empty>}
      </div>
    </main>
        {branchCreateTenantId && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !branchCreateBusy) setBranchCreateTenantId(""); }}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="branch-create-title"><div className="modal-head"><div><p className="eyebrow">RESTORAN ONBOARDING</p><h2 id="branch-create-title">Birinchi filial</h2></div><button type="button" className="icon-button" aria-label="Yopish" onClick={() => setBranchCreateTenantId("")} disabled={branchCreateBusy}><X size={20} /></button></div>{branchCreateError && <div className="alert" role="alert" style={{ margin: "12px 22px 0" }}>{branchCreateError}</div>}<form className="modal-body form-stack" onSubmit={submitTenantBranchCreation}><label>Filial nomi<input value={branchCreateName} onChange={event => setBranchCreateName(event.target.value)} required minLength={2} maxLength={120} /></label><label>Filial kodi<input value={branchCreateCode} onChange={event => setBranchCreateCode(event.target.value)} required minLength={2} maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9_-]{0,30}[A-Za-z0-9]" placeholder="NORTH_MAIN" autoCapitalize="characters" autoCorrect="off" /></label><label>Manzil<input value={branchCreateAddress} onChange={event => setBranchCreateAddress(event.target.value)} maxLength={240} /></label><label>Telefon<MaskedPhoneInput mode="contact" value={branchCreatePhone} onValueChange={setBranchCreatePhone} maxLength={40} /></label><p className="muted">Filial hozircha faolsiz yaratiladi. Tenant, domen, printer va integratsiyalar tekshirilmaguncha buyurtmalar qabul qilinmaydi.</p><div className="modal-actions"><button type="button" className="button subtle" onClick={() => setBranchCreateTenantId("")} disabled={branchCreateBusy}>Bekor qilish</button><button className="button primary" type="submit" disabled={branchCreateBusy || !branchCreateCode.trim() || !branchCreateName.trim()}><Plus size={16} />{branchCreateBusy ? "Yaratilmoqda..." : "Filial yaratish"}</button></div></form></div></div>}
        {tenantLifecycleTarget && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !tenantLifecycleBusy) closeTenantLifecycle(); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="tenant-lifecycle-title">
            <div className="modal-head"><div><p className="eyebrow">TENANT HAYOT SIKLI</p><h2 id="tenant-lifecycle-title">{tenantLifecycleTarget.action === "archive" ? "Restoranni arxivlash" : "Restoranni tiklash"}</h2></div><button type="button" className="icon-button" aria-label="Yopish" onClick={closeTenantLifecycle} disabled={tenantLifecycleBusy}><X size={20} /></button></div>
            {tenantLifecycleError && <div className="alert" role="alert" style={{ margin: "12px 22px 0" }}>{tenantLifecycleError}</div>}
            {tenantLifecycleLoading && <div className="modal-body"><Skeleton /></div>}
            {!tenantLifecycleLoading && tenantLifecyclePreview && <form className="modal-body form-stack" onSubmit={submitTenantLifecycle}>
              <div><strong>{tenantLifecyclePreview.tenant.name}</strong><p className="muted">{tenantLifecyclePreview.tenant.code} · {tenantLifecyclePreview.tenant.status}</p></div>
              {tenantLifecycleTarget.action === "archive" ? <>
                <div className="alert" role="status">Domen routingi va restoran a'zolarining kirishi to'xtaydi. Filiallar, buyurtmalar, to'lovlar, mijozlar, foydalanuvchi a'zoliklari va audit yozuvlari saqlanadi. Keyin tiklash mumkin.</div>
                <div className="tenant-setup-steps" aria-label="Saqlanadigan bog'liq ma'lumotlar">
                  <div className="tenant-setup-row"><div><strong>{tenantLifecyclePreview.records.branches} ta filial</strong><p>Filial sozlamalari o'chirilmaydi.</p></div></div>
                  <div className="tenant-setup-row"><div><strong>{tenantLifecyclePreview.records.domains} ta domen ({tenantLifecyclePreview.records.verifiedDomains} tasi tasdiqlangan)</strong><p>Domen yozuvlari saqlanadi, arxiv davrida routing bloklanadi.</p></div></div>
                  <div className="tenant-setup-row"><div><strong>{tenantLifecyclePreview.records.memberships} ta foydalanuvchi a'zoligi</strong><p>Hisoblar va rollar o'chirilmaydi.</p></div></div>
                  <div className="tenant-setup-row"><div><strong>{tenantLifecyclePreview.records.customers} ta mijoz</strong><p>Mijoz profillari saqlanadi.</p></div></div>
                  <div className="tenant-setup-row"><div><strong>{tenantLifecyclePreview.records.orders} ta buyurtma · {tenantLifecyclePreview.records.payments} ta to'lov</strong><p>Moliyaviy va buyurtma tarixi saqlanadi.</p></div></div>
                  <div className="tenant-setup-row"><div><strong>{tenantLifecyclePreview.records.openOrders} ta ochiq buyurtma · {tenantLifecyclePreview.records.platformSites} ta kuzatuv yozuvi</strong><p>Ochiq buyurtma bo'lsa arxivlash bloklanadi.</p></div></div>
                </div>
                {!tenantLifecyclePreview.canArchive && <div className="alert" role="alert"><AlertTriangle size={17} />{tenantLifecyclePreview.blockReason || "Bu tenantni arxivlab bo'lmaydi."}</div>}
              </> : <div className="alert" role="status">{tenantLifecyclePreview.restoreStatus
                ? `Tenant ${tenantLifecyclePreview.restoreStatus} holatiga qaytariladi. Oldingi domenlar va a'zoliklar tiklanadi.`
                : "Tiklash uchun ishonchli arxiv auditi topilmadi; bu amal bloklangan."}</div>}
              <label>Amal sababi<input value={tenantLifecycleReason} onChange={event => setTenantLifecycleReason(event.target.value)} required minLength={10} maxLength={500} placeholder="Masalan: restoran egasi faoliyatni yopishni so'radi" /></label>
              <label>Restoran kodini aynan kiriting: {tenantLifecyclePreview.tenant.code}<input value={tenantLifecycleConfirmation} onChange={event => setTenantLifecycleConfirmation(event.target.value.toUpperCase())} required maxLength={32} autoCapitalize="characters" autoComplete="off" spellCheck={false} /></label>
              <div className="modal-actions"><button type="button" className="button subtle" onClick={closeTenantLifecycle} disabled={tenantLifecycleBusy}>Bekor qilish</button><button className="button primary" type="submit" disabled={tenantLifecycleBusy || tenantLifecycleLoading || tenantLifecycleConfirmation.trim() !== tenantLifecyclePreview.tenant.code || tenantLifecycleReason.trim().length < 10 || (tenantLifecycleTarget.action === "archive" ? !tenantLifecyclePreview.canArchive : !tenantLifecyclePreview.restoreStatus)}>{tenantLifecycleBusy ? "Saqlanmoqda..." : tenantLifecycleTarget.action === "archive" ? "Arxivlash" : "Tiklash"}</button></div>
            </form>}
          </div>
        </div>}
        {tenantCreateOpen && <TenantOnboardingModal onClose={() => setTenantCreateOpen(false)} onCreated={() => { setNotice("Restoran va owner tayyorlandi; DNS va routing sozlangach kirish ochiladi."); void loadTenants(); }} />}
    {modal && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) { setModal(null); setProvisioned(null); } }}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div className="modal-head"><div><p className="eyebrow">BESTTEAM CONTROL</p><h2 id="modal-title">{modal === "create" ? "Monitoring obyektini qo'shish" : modal === "edit" ? "Monitoring obyektini tahrirlash" : modal === "rotate" ? "Agent tokenini yangilash" : "Kuzatuv holati"}</h2></div><button className="icon-button" aria-label="Yopish" onClick={() => { setModal(null); setProvisioned(null); }}><X size={20} /></button></div>{modalError && <div className="alert" role="alert" style={{ margin: "12px 22px 0" }}>{modalError}</div>}{provisioned ? <div className="modal-body"><p className="muted">Token faqat shu oynada ko'rinadi. Uni loyiha serveridagi agent sozlamasiga kiriting.</p><label className="token-field">Agent tokeni<code>{provisioned.agentToken}</code></label><button className="button primary full" onClick={async () => { await navigator.clipboard.writeText(provisioned.agentToken); setNotice("Token nusxalandi."); }}><Clipboard size={16} />Nusxalash</button><button className="button subtle full" onClick={() => { setModal(null); setProvisioned(null); }}>Tayyor</button></div> : modal === "create" || modal === "edit" ? <form className="modal-body form-stack" onSubmit={submitSite}><label>Loyiha nomi<input value={name} onChange={event => setName(event.target.value)} required minLength={2} /></label><label>Loyiha kodi<input value={productCode} onChange={event => setProductCode(event.target.value)} required placeholder="MAZETTO_FOOD" /></label><label>Restoran tenanti<select value={tenantId} onChange={event => setTenantId(event.target.value)} disabled={tenantsLoading}><option value="">Tenantga bog‘lanmagan</option>{tenants.map(tenant => <option key={tenant.id} value={tenant.id}>{tenant.name} ({tenant.code})</option>)}</select><small className="report-product">Faqat mavjud tenantga bog‘lanadi; restoran statusi va ilovalari o‘zgarmaydi.</small></label><label>Sayt manzili<input type="url" value={websiteUrl} onChange={event => setWebsiteUrl(event.target.value)} required placeholder="https://restaurant.uz" /></label><label>API holat manzili<input type="url" value={apiHealthUrl} onChange={event => setApiHealthUrl(event.target.value)} required placeholder="https://api.restaurant.uz/health" /></label><div className="modal-actions"><button type="button" className="button subtle" onClick={() => setModal(null)}>Bekor qilish</button><button className="button primary" type="submit" disabled={busy}><Check size={16} />{busy ? "Saqlanmoqda..." : "Saqlash"}</button></div></form> : <div className="modal-body"><p>{modal === "rotate" ? "Eski agent tokeni darhol ishlamay qoladi. Davom etasizmi?" : selected?.isActive ? "Bu monitoring obyekti uchun kuzatuvni to'xtatasizmi?" : "Bu monitoring obyekti uchun kuzatuvni yoqasizmi?"}</p><div className="modal-actions"><button className="button subtle" onClick={() => setModal(null)}>Bekor qilish</button><button className="button primary" onClick={() => void confirmAction()} disabled={busy}>{busy ? "Bajarilmoqda..." : "Tasdiqlash"}</button></div></div>}</div></div>}
    {passwordModalOpen && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !passwordBusy) setPasswordModalOpen(false); }}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="password-modal-title"><div className="modal-head"><div><p className="eyebrow">HISOB XAVFSIZLIGI</p><h2 id="password-modal-title">Parolni almashtirish</h2></div><button className="icon-button" aria-label="Yopish" onClick={() => setPasswordModalOpen(false)}><X size={20} /></button></div><form className="modal-body form-stack" onSubmit={changeOwnPassword}><label>Joriy parol<input type="password" autoComplete="current-password" value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} required /></label><label>Yangi parol<input type="password" autoComplete="new-password" value={newPassword} onChange={event => setNewPassword(event.target.value)} required minLength={12} maxLength={128} /></label><label>Yangi parolni takrorlang<input type="password" autoComplete="new-password" value={passwordConfirmation} onChange={event => setPasswordConfirmation(event.target.value)} required minLength={12} maxLength={128} /></label>{passwordError && <p className="form-error" role="alert">{passwordError}</p>}<div aria-live="polite"><p className="password-rule" data-met={newPassword.length >= 12 && newPassword.length <= 128}>{newPassword.length >= 12 && newPassword.length <= 128 ? "✓" : "·"} 12–128 belgi</p><p className="password-rule" data-met={Boolean(newPassword) && newPassword !== currentPassword}>{newPassword && newPassword !== currentPassword ? "✓" : "·"} Joriy paroldan farq qiladi</p><p className="password-rule" data-met={Boolean(newPassword) && newPassword === passwordConfirmation}>{newPassword && newPassword === passwordConfirmation ? "✓" : "·"} Takroriy parol mos</p></div><p className="muted">Saqlangandan so'ng sessiyalar tugaydi.</p><div className="modal-actions"><button type="button" className="button subtle" onClick={() => setPasswordModalOpen(false)}>Bekor qilish</button><button className="button primary" type="submit" disabled={passwordBusy}><KeyRound size={16} />{passwordBusy ? "Saqlanmoqda..." : "Parolni saqlash"}</button></div></form></div></div>}
  </div>;
}

function Metric({ icon, label, value, caption, tone = "normal", href }: { icon: ReactNode; label: string; value: number | string; caption: string; tone?: string; href?: string }) {
  const content = <><span className={"metric-icon tone-" + tone}>{icon}</span><span className="metric-copy"><span className="metric-label">{label}</span><strong className={typeof value === "string" ? "metric-value-long" : undefined}>{value}</strong><small>{caption}</small></span></>;
  if (!href) return <div className="metric">{content}</div>;
  return <Link className="metric metric-link" href={href} aria-label={label + ": " + value + ". " + caption + ". Tafsilotlarni ochish"}>{content}<span className="metric-open" aria-hidden="true"><ArrowRight size={16} /></span></Link>;
}
function Service({ title, icon, status, value, detail }: { title: string; icon: ReactNode; status: string; value: string; detail: string }) { return <div className="service-item"><div className="service-top"><span className="service-icon">{icon}</span><Status status={status} label={status === "ONLINE" ? "Onlayn" : status === "OFFLINE" ? "Oflayn" : status === "UNKNOWN" ? "Noma'lum" : status === "WAITING" ? "Kutilmoqda" : status === "DEGRADED" ? "Nosozlik" : status === "DISABLED" ? "O'chirilgan" : status} /></div><h3>{title}</h3><strong>{value}</strong><small>{detail}</small></div>; }
function Skeleton() { return <div className="skeleton" aria-label="Yuklanmoqda"><span /><span /><span /></div>; }
function GlobalEvents({ events, onAcknowledge, acknowledgingId = "", emptyText = "Hodisalar hali qayd etilmagan." }: { events: GlobalSiteEvent[]; onAcknowledge?: (event: GlobalSiteEvent) => void; acknowledgingId?: string; emptyText?: string }) {
  if (!events.length) return <Empty>{emptyText}</Empty>;
  return <div className="global-events">{events.map(event => {
    const alert = requiresAcknowledgement(event.code);
    return <div className="global-event" key={event.id}>
      <EventMarker code={event.code} />
      <Link href={`/restaurants/${event.siteId}`} className="global-event-copy"><strong>{eventLabels[event.code] || event.code}</strong><small>{event.site.name}{event.branchName ? ` · ${event.branchName}` : ""}</small></Link>
      {event.acknowledgedAt ? <span className="ack-status">Ko'rib chiqildi: {event.acknowledgedBy?.displayName || event.acknowledgedBy?.email || event.acknowledgedBy?.phone || "BestTeam egasi"} · {dateLabel(event.acknowledgedAt)}</span> : alert && onAcknowledge ? <button className="button subtle acknowledge-button" onClick={() => onAcknowledge(event)} disabled={acknowledgingId === event.id}>{acknowledgingId === event.id ? "Saqlanmoqda..." : "Ko'rib chiqildi"}</button> : null}
      <time>{dateLabel(event.occurredAt)}</time><Link className="icon-button" title="Restoranni ochish" aria-label={`${event.site.name} jurnalini ochish`} href={`/restaurants/${event.siteId}`}><ArrowRight size={16} /></Link>
    </div>;
  })}</div>;
}
function SiteTable({ sites, loading, onOpen }: { sites: Site[]; loading: boolean; onOpen?: (id: string, event: React.MouseEvent<HTMLAnchorElement>) => void }) { if (loading) return <Skeleton />; if (!sites.length) return <Empty>Restoranlar topilmadi.</Empty>; return <div className="table-wrap monitoring-table"><table><thead><tr><th>Restoran</th><th>Holat</th><th>Sayt</th><th>API</th><th>Agent</th><th>Oshxona navbati</th><th>So'nggi aloqa</th><th><span className="sr-only">Ochish</span></th></tr></thead><tbody>{sites.map(site => <tr key={site.id} data-monitoring-site={site.id}><td><Link className="table-link" href={`/restaurants/${site.id}`} onClick={(event) => onOpen?.(site.id,event)}><span className="restaurant-avatar">{site.name.slice(0, 2).toUpperCase()}</span><span><strong>{site.name}</strong><small>{site.productCode}</small></span></Link></td><td><Status status={siteStatus(site)} label={statusText(siteStatus(site))} /></td><td><Status status={site.website.status} label={probeText(site.website)} /></td><td><Status status={site.api.status} label={probeText(site.api)} /></td><td><Status status={site.agentStatus} label={{ ONLINE: "Ulangan", DEGRADED: "Muammo bor", OFFLINE: "Ulanmagan", WAITING: "Kutilmoqda", DISABLED: "Kuzatuv o'chiq" }[site.agentStatus]} /></td><td>{hasLiveHeartbeat(site) ? site.heartbeat?.totals.kitchenQueue ?? "—" : "—"}</td><td>{dateLabel(site.lastHeartbeatAt)}</td><td><Link className="icon-button" title="Batafsil" aria-label={`${site.name} batafsil`} href={`/restaurants/${site.id}`} onClick={(event) => onOpen?.(site.id,event)}><ArrowRight size={17} /></Link></td></tr>)}</tbody></table></div>; }
