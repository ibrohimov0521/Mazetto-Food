"use client";

import Link from "next/link";
import { Search, X } from "lucide-react";
import { SearchFrame } from "../../../customer-web/components/shared-search-frame";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { apiFetch } from "../../lib/api";
import { hasPermission, type AuthUser } from "../../lib/auth";
import { checkRouteAccess } from "../../lib/route-access";

const domains = {
  products: { label: "Mahsulotlar", permission: "MENU_VIEW", path: /^\/admin\/products(?:\/[A-Za-z0-9_-]+)?$/, key: "productId" },
  orders: { label: "Buyurtmalar", permission: "ORDER_VIEW", path: /^\/admin\/orders\/[A-Za-z0-9_-]+$/, key: "" },
  receipts: { label: "Cheklar", permission: "RECEIPT_VIEW", path: /^\/admin\/receipts$/, key: "receiptId" },
  customers: { label: "Mijozlar", permission: "CUSTOMER_VIEW", path: /^\/admin\/customers$/, key: "customerId" },
  staff: { label: "Xodimlar", permission: "STAFF_VIEW", path: /^\/admin\/staff(?:\/[A-Za-z0-9_-]+)?$/, key: "staffId" },
  shifts: { label: "Smenalar", permission: "SHIFT_VIEW_BRANCH", path: /^\/admin\/shifts\/history$/, key: "shiftId" },
} as const;
type Kind = keyof typeof domains;
type Group = { kind: Kind; items: { id: string; title: string; subtitle?: string; href: string }[] };
type Result = { groups: Group[] };

const allows = (user: AuthUser, kind: Kind) =>
  hasPermission(user, domains[kind].permission) &&
  (kind !== "customers" || !user.tenantFeatures || user.tenantFeatures.includes("CUSTOMER_WEB"));

export function canUseAdminGlobalSearch(user: AuthUser | null): boolean {
  return Boolean(user && hasPermission(user, "ADMIN_ACCESS") &&
    !user.roles.some((role) => role.startsWith("PLATFORM_")) &&
    (Object.keys(domains) as Kind[]).some((kind) => allows(user, kind)));
}

function safeResultHref(href: string, kind: Kind, user: AuthUser): boolean {
  if (!href.startsWith("/admin/") || /[\\\r\n]/.test(href)) return false;
  const { pathname, hash, searchParams } = new URL(href, "https://preview.invalid");
  const rule = domains[kind];
  return !hash && rule.path.test(pathname) && checkRouteAccess(user, pathname) === "allowed" &&
    [...searchParams].every(([key, value]) => key === rule.key && /^[A-Za-z0-9_-]{1,80}$/.test(value));
}

export function AdminGlobalSearch({ user }: { user: AuthUser }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const debounce = useRef<number | null>(null);
  const titleId = useId();
  const helpId = useId();
  const [query, setQuery] = useState("");
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");

  useEffect(() => () => { active.current?.abort(); if (debounce.current !== null) window.clearTimeout(debounce.current); }, []);

  function clearResult() {
    if (debounce.current !== null) window.clearTimeout(debounce.current);
    debounce.current = null;
    active.current?.abort();
    active.current = null;
    setGroups(null);
    setState("idle");
  }

  function close() {
    clearResult();
    setQuery("");
    if (dialogRef.current?.open) dialogRef.current.close();
    launcher.current?.focus();
  }

  async function search(value: string) {
    value = value.trim();
    if (value.length < 2 || value.length > 64 || !dialogRef.current?.open) return;
    clearResult();
    const request = new AbortController();
    active.current = request;
    setState("loading");
    const timeout = window.setTimeout(() => {
      if (active.current !== request || request.signal.aborted) return;
      request.abort();
      setState("error");
    }, 8000);
    try {
      const result = await apiFetch<Result>("/admin-search", {
        method: "POST", body: JSON.stringify({ query: value }), signal: request.signal, cache: "no-store",
      });
      if (active.current !== request || request.signal.aborted) return;
      setGroups(result.groups.filter(({ kind }) => Object.hasOwn(domains, kind) && allows(user, kind))
        .map(({ kind, items }) => ({ kind, items: items.slice(0, 4).filter(({ href }) => safeResultHref(href, kind, user)) }))
        .filter(({ items }) => items.length > 0));
      setState("idle");
    } catch {
      if (active.current === request && !request.signal.aborted) setState("error");
    } finally {
      window.clearTimeout(timeout);
      if (active.current === request) active.current = null;
    }
  }

  function changeQuery(value: string) {
    clearResult();
    setQuery(value);
    if (value.trim().length >= 2 && value.trim().length <= 64) {
      debounce.current = window.setTimeout(() => { void search(value); }, 300);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state !== "loading") void search(query);
  }

  return (
    <>
      <button
        aria-label="Admin bo‘yicha qidirish"
        ref={launcher}
        type="button"
        aria-haspopup="dialog"
        className="grid size-11 shrink-0 place-items-center rounded-mz-control text-mz-shell-fg hover:bg-mz-shell-raised focus-visible:outline-2 focus-visible:outline-offset-1"
        onClick={() => {
          dialogRef.current?.showModal();
          inputRef.current?.focus();
        }}
      >
        <Search aria-hidden="true" size={20} />
      </button>
      <dialog
        aria-labelledby={titleId}
        ref={dialogRef}
        onClose={close}
        onCancel={(event) => { event.preventDefault(); close(); }}
        onKeyDownCapture={(event) => {
          // Some browsers use Escape to clear a nonempty native search input
          // before delivering the dialog's cancel event.
          if (event.key === "Escape") { event.preventDefault(); close(); }
        }}
        className="fixed left-1/2 top-4 m-0 max-h-[calc(100dvh-2rem)] w-[min(35rem,calc(100vw-1.5rem))] -translate-x-1/2 overflow-y-auto overscroll-contain rounded-mz-card border border-mz-border bg-mz-surface p-3 text-mz-text shadow-mz-overlay backdrop:bg-black/50 sm:top-14 sm:max-h-[calc(100dvh-5rem)] sm:p-5"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="min-w-0 text-base font-semibold" id={titleId}>Admin bo‘yicha qidirish</h2>
        </div>
        <p className="mb-3 text-sm text-mz-text-muted" id={helpId}>Faqat sizga ruxsat berilgan bo‘limlar qidiriladi. Kamida 2 ta belgi kiriting.</p>
        <form onSubmit={submit}>
          <SearchFrame className="mz-admin-search-frame" cancel={{ label: "Bekor", accessibleLabel: "Qidiruvni yopish", onClick: close }}>
            <input aria-label="Qidiruv so‘rovi" aria-describedby={helpId} autoComplete="off" ref={inputRef} type="search" maxLength={64} value={query}
              placeholder="Mahsulot, #ID yoki telefon"
              onChange={(event) => changeQuery(event.target.value)} />
            <button type="submit" disabled={query.trim().length < 2 || state === "loading"}
              className="min-h-11 shrink-0 rounded-mz-control bg-mz-primary px-2.5 font-semibold text-mz-primary-fg disabled:opacity-60">Qidirish</button>
            {query && <button type="button" className="mz-search-clear" aria-label="Qidiruvni tozalash" onClick={() => { changeQuery(""); inputRef.current?.focus({preventScroll:true}); }}><X size={16} aria-hidden="true" /></button>}
          </SearchFrame>
        </form>
        <div role="status" className="mt-2 text-sm text-mz-text-muted">
          {state === "loading" ? "Qidirilmoqda…" : groups ? (groups.length ? groups.reduce((sum, group) => sum + group.items.length, 0) + " ta natija" : "Mos natija topilmadi.") : null}
        </div>
        {state === "error" ? <p role="alert" className="mt-2 text-sm text-mz-danger">Qidiruv bajarilmadi. Qayta urinib ko‘ring.</p> : null}
        {groups?.map(({ kind, items }) => (
          <section className="mt-3" key={kind}>
            <h3 className="border-b border-mz-border pb-1 text-sm font-semibold">{domains[kind].label}</h3>
            <ul>
              {items.map((item) => (
                <li key={item.id}>
                  <Link prefetch={false} href={item.href} onClick={close}
                    className="grid min-h-11 min-w-0 content-center gap-0.5 rounded-mz-control px-2 py-1.5 hover:bg-mz-surface-sunken focus-visible:outline-2 focus-visible:outline-mz-focus">
                    <span className="break-words text-sm font-medium">{item.title}</span>
                    {item.subtitle ? <span className="break-words text-xs text-mz-text-muted">{item.subtitle}</span> : null}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </dialog>
    </>
  );
}
