"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useAuth } from "../../components/auth/auth-provider";
import { getPrimaryRedirect } from "../../lib/auth";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Trash2 } from "lucide-react";
import { isStaffEmail, normalizeStaffEmail, StaffSessionTakeoverRequired } from "../../lib/staff-password-login.mjs";
import { DesktopEnrollmentBadge } from "../../components/auth/desktop-enrollment";

export default function LoginPage() {
  const { isReady, login, session } = useAuth();
  const router = useRouter();
  const initialSessionHandled = useRef(false);

  useEffect(() => {
    if (!isReady || initialSessionHandled.current) return;
    initialSessionHandled.current = true;
    if (session) {
      router.replace(getPrimaryRedirect(session.user));
    }
  }, [isReady, router, session]);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [hasDesktopCredentialStore, setHasDesktopCredentialStore] =
    useState(false);
  const [savedIdentifiers, setSavedIdentifiers] = useState<string[]>([]);
  const [selectedSavedIdentifier, setSelectedSavedIdentifier] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [takeover, setTakeover] = useState<StaffSessionTakeoverRequired | null>(null);
  const takeoverDialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = takeoverDialog.current;
    if (!dialog) return;
    if (takeover && !dialog.open) dialog.showModal();
    else if (!takeover && dialog.open) dialog.close();
  }, [takeover]);

  useEffect(() => {
    const credentials = window.mazettoDesktop?.auth?.credentials;
    if (!credentials) return;

    let active = true;
    setHasDesktopCredentialStore(true);
    void credentials
      .list()
      .then((identifiers) => {
        if (active) setSavedIdentifiers(identifiers.filter(isStaffEmail));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  function selectSavedAccount(identifier: string) {
    setSelectedSavedIdentifier(identifier);
    setError(null);
    setShowPassword(false);
    setPassword("");
    if (identifier) setIdentifier(identifier);
  }

  async function removeSavedAccount() {
    const credentials = window.mazettoDesktop?.auth?.credentials;
    if (!credentials || !selectedSavedIdentifier) return;
    try {
      const nextIdentifiers = await credentials.remove(selectedSavedIdentifier);
      setSavedIdentifiers(nextIdentifiers.filter(isStaffEmail));
      setSelectedSavedIdentifier("");
      setShowPassword(false);
      setPassword("");
    } catch {
      setError("Saqlangan loginni o'chirib bo'lmadi.");
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setShowPassword(false);
    if (!takeover) await attemptLogin();
  }

  async function attemptLogin(sessionTakeoverToken = "") {
    if (isSubmitting) return;
    setError(null);
    setIsSubmitting(true);

    const currentIdentifier = normalizeStaffEmail(identifier);
    const useSavedCredential =
      Boolean(selectedSavedIdentifier) &&
      currentIdentifier === normalizeStaffEmail(selectedSavedIdentifier) &&
      !password;

    try {
      await login(currentIdentifier, password, useSavedCredential, sessionTakeoverToken);
      setTakeover(null);
    } catch (loginError) {
      if (loginError instanceof StaffSessionTakeoverRequired) {
        setTakeover(loginError);
        return;
      }
      setTakeover(null);
      setError(
        loginError instanceof Error
          ? loginError.message
          : "Kirish amalga oshmadi",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-white px-6 py-10">
      <section className="grid w-full max-w-5xl overflow-hidden rounded-3xl border border-emerald-100 bg-white shadow-[0_24px_80px_rgba(15,118,110,0.14)] lg:grid-cols-[1fr_0.9fr]">
        <div className="flex flex-col justify-between bg-[#004f55] p-5 text-white lg:min-h-[440px] lg:p-10">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.16em] text-emerald-100">
              MAZETTO FOOD
            </p>

          </div>
        </div>

        <form
          className="flex min-w-0 flex-col justify-center gap-5 p-5 sm:p-8"
          onSubmit={handleSubmit}
        >
          <div>
            <h1 className="text-3xl font-semibold text-mz-text">
              Xodim sifatida kirish
            </h1>
            <p className="mt-2 text-sm text-neutral-500">
              Ish emailingiz va parolingizni kiriting.
            </p>
          </div>

          {hasDesktopCredentialStore && savedIdentifiers.length > 0 ? (
            <div className="flex items-end gap-2">
              <label className="grid min-w-0 flex-1 gap-2 text-sm font-medium text-neutral-700">
                Saqlangan hisob
                <select
                  className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-3 text-sm text-neutral-900 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100"
                  value={selectedSavedIdentifier}
                  disabled={isSubmitting}
                  onChange={(event) =>
                    void selectSavedAccount(event.target.value)
                  }
                >
                  <option value="">Hisobni tanlang</option>
                  {savedIdentifiers.map((savedIdentifier) => (
                    <option key={savedIdentifier} value={savedIdentifier}>
                      {savedIdentifier}
                    </option>
                  ))}
                </select>
              </label>
              {selectedSavedIdentifier ? (
                <button
                  type="button"
                  title="Saqlangan hisobni o'chirish"
                  aria-label="Saqlangan hisobni o'chirish"
                  disabled={isSubmitting}
                  className="mb-0.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-neutral-200 text-neutral-600 hover:border-red-200 hover:text-red-700"
                  onClick={() => void removeSavedAccount()}
                >
                  <Trash2 size={17} />
                </button>
              ) : null}
            </div>
          ) : null}
          <label className="grid gap-2 text-sm font-medium text-neutral-700">
            Email
            <input
              className="rounded-2xl border border-neutral-200 bg-white px-4 py-3 text-base text-neutral-950 outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100"
              value={identifier}
              type="email"
              name="username"
              disabled={isSubmitting}
              onChange={(event) => {
                const value = event.target.value;
                setIdentifier(value);
                if (
                  selectedSavedIdentifier &&
                  normalizeStaffEmail(value) !== normalizeStaffEmail(selectedSavedIdentifier)
                ) {
                  setSelectedSavedIdentifier("");
                }
              }}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
            />
          </label>

          <div className="grid min-w-0 gap-2 text-sm font-medium text-neutral-700">
            <label htmlFor="staff-login-password">Parol</label>
            <div className="relative min-w-0">
              <input
                aria-describedby="staff-login-password-help"
                className="w-full rounded-2xl border border-neutral-200 bg-white py-3 pl-4 pr-14 text-base text-neutral-950 outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100"
                id="staff-login-password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  if (event.target.value) setSelectedSavedIdentifier("");
                  else setShowPassword(false);
                }}
                type={showPassword ? "text" : "password"}
                name="password"
                autoComplete="current-password"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={selectedSavedIdentifier ? "Saqlangan parol" : undefined}
                required={!selectedSavedIdentifier}
              />
              <button
                aria-controls="staff-login-password"
                aria-label="Parol ko‘rinishi"
                aria-pressed={showPassword}
                className="absolute inset-y-0 right-1 my-auto grid size-11 place-items-center rounded-mz-control text-neutral-700 hover:bg-emerald-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-600 disabled:text-neutral-400"
                disabled={!password || isSubmitting}
                onClick={() => setShowPassword((visible) => !visible)}
                title={showPassword ? "Parolni yashirish" : "Parolni ko‘rsatish"}
                type="button"
              >
                {showPassword ? <EyeOff aria-hidden="true" size={19} /> : <Eye aria-hidden="true" size={19} />}
              </button>
            </div>
            <p className="font-normal text-neutral-600" id="staff-login-password-help">
              Parol esdan chiqdimi? Restoran administratoriga murojaat qiling. U yangi parol o‘rnatib beradi.
            </p>
          </div>

          {error ? (
            <div
              role="alert"
              className="rounded-lg border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              {error}
            </div>
          ) : null}

          <button
            className="rounded-lg bg-[#ffd52e] px-5 py-3 text-sm font-bold text-[#07373a] shadow-sm transition hover:bg-[#f4c916] active:bg-[#e7bb0e] disabled:cursor-not-allowed disabled:opacity-60"
            disabled={isSubmitting}
            type="submit"
          >
            {isSubmitting ? "Kirilmoqda..." : "Kirish"}
          </button>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <DesktopEnrollmentBadge />
          </div>
        </form>
      </section>
      <dialog
        ref={takeoverDialog}
        aria-labelledby="staff-takeover-title"
        aria-describedby="staff-takeover-description"
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-emerald-100 bg-white p-5 text-mz-text shadow-xl backdrop:bg-slate-950/50"
        onCancel={(event) => {
          event.preventDefault();
          if (!isSubmitting) setTakeover(null);
        }}
      >
        {takeover ? (
          <>
            <h2 id="staff-takeover-title" className="text-lg font-semibold">Bu hisob boshqa qurilmada ochiq</h2>
            <div id="staff-takeover-description" className="mt-2 space-y-2 text-sm">
              <p><strong>Faol qurilma:</strong> {takeover.deviceLabel || "Nomi aniqlanmagan"}</p>
              {takeover.signedInAt ? (
                <p>Kirilgan vaqt: {new Date(takeover.signedInAt).toLocaleString("uz-UZ", {
                  dateStyle: "short", timeStyle: "short", timeZone: "Asia/Tashkent",
                })}</p>
              ) : null}
              <p>Eski qurilmadan chiqib, shu qurilmada hisobga kirmoqchimisiz?</p>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" autoFocus disabled={isSubmitting} className="rounded-lg border px-4 py-2 text-sm" onClick={() => setTakeover(null)}>Bekor qilish</button>
              <button type="button" disabled={isSubmitting} className="rounded-lg bg-[#ffd52e] px-5 py-2 text-sm font-semibold" onClick={() => void attemptLogin(takeover.sessionTakeoverToken)}>
                {isSubmitting ? "Kirilmoqda..." : "OK"}
              </button>
            </div>
          </>
        ) : null}
      </dialog>
    </main>
  );
}
