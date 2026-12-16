"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import {
  canAccessStaffWorkspace,
  getApiBaseUrl,
  getStaffLoginApiBaseUrl,
  getStaffSessionApiBaseUrl,
  getPrimaryRedirect,
  type AuthSession,
  type AuthUser,
} from "../../lib/auth";
import { isStaffEmail, normalizeStaffEmail, submitStaffPasswordLogin } from "../../lib/staff-password-login.mjs";
import {
  hydrateSession,
  readSessionForRefresh,
  sameLogin,
  withStaffBrowserAuthLock,
  subscribeToSession,
  writeSession,
} from "../../lib/session";

type AuthContextValue = {
  isReady: boolean;
  session: AuthSession | null;
  user: AuthUser | null;
  login: (
    identifier: string,
    password: string,
    useSavedCredential?: boolean,
    sessionTakeoverToken?: string,
  ) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

type CurrentShiftResponse = {
  status?: string;
} | null;

type ApiEnvelope<T> = {
  success: boolean;
  data?: T;
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [session, setSession] = useState<AuthSession | null>(null);
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    let active = true;
    void hydrateSession().then((storedSession) => {
      if (!active) return;
      setSession(storedSession);
      setIsReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  /*
   * `lib/api.ts` token yangilaganda yoki sessiya tugaganini aniqlaganda
   * shu yerga xabar keladi. Sessiya yo'qolgan bo'lsa login'ga yo'naltiramiz.
   */
  useEffect(() => {
    return subscribeToSession((nextSession) => {
      setSession(nextSession);

      if (!nextSession) {
        router.replace("/login");
      }
    });
  }, [router]);

  const login = useCallback(
    async (
      identifier: string,
      password: string,
      useSavedCredential = false,
      sessionTakeoverToken = "",
    ) => {
      identifier = normalizeStaffEmail(identifier);
      if (!isStaffEmail(identifier)) throw new Error("Ish emailingizni kiriting.");
      const desktopAuth = window.mazettoDesktop?.auth;
      const desktopLogin = desktopAuth?.login;
      if (desktopLogin) {
        let session: AuthSession;
        try {
          session = (await desktopLogin({
            identifier,
            password,
            useSavedCredential,
          })) as AuthSession;
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          if (message.toLowerCase().includes("invalid credentials")) {
            throw new Error(
              "Login yoki parol noto'g'ri. Saqlangan hisobni tanlang yoki ma'lumotlarni qayta kiriting.",
            );
          }
          throw new Error(
            message.replace(
              /^Error invoking remote method '[^']+': Error:\s*/i,
              "",
            ),
          );
        }

        writeSession(session);
        router.replace(await getLoginRedirect(session));
        return;
      }

      const baseUrl = getStaffLoginApiBaseUrl();
      const session = await withStaffBrowserAuthLock(async () => {
        const authenticated = await submitStaffPasswordLogin(baseUrl, identifier, password, fetch, sessionTakeoverToken) as AuthSession;
        const next: AuthSession = {
          ...authenticated,
          ...(baseUrl === "/api/v1" ? { staffAuthSameOrigin: true } : {}),
        };
        writeSession(next);
        return next;
      });
      router.replace(await getLoginRedirect(session));
    },
    [router],
  );

  const logout = useCallback(() => withStaffBrowserAuthLock(async () => {
    const active = readSessionForRefresh();
    if (active && (!session || !sameLogin(active, session))) return;
    const refreshToken = active?.tokens.refreshToken;

    if (session && active) {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 4000);
      try {
        await fetch(`${getStaffSessionApiBaseUrl(session)}/auth/logout`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(refreshToken ? { refreshToken } : {}),
          credentials: "include",
          signal: controller.signal,
        });
      } catch {
        // Clear the local session even if the server cannot be reached.
      } finally {
        window.clearTimeout(timeout);
      }
    }

    // Sessiyani tozalash login'ga yo'naltirishni ham ishga tushiradi (yuqoridagi subscribe).
    const latest = readSessionForRefresh();
    if (!latest || (session && sameLogin(latest, session))) writeSession(null);
  }), [session]);

  const value = useMemo<AuthContextValue>(
    () => ({
      isReady,
      session,
      user: session?.user ?? null,
      login,
      logout,
    }),
    [isReady, login, logout, session],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

async function getLoginRedirect(session: AuthSession): Promise<string> {
  const fallbackRedirect = getPrimaryRedirect(session.user);

  if (
    typeof window !== "undefined" &&
    window.navigator.userAgent.includes("MAZETTO-Desktop/")
  ) {
    try {
      const desktopStatus = await fetch(
        "http://127.0.0.1:7359/desktop/status",
        {
          cache: "no-store",
        },
      );
      const desktopPayload = desktopStatus.ok
        ? ((await desktopStatus.json()) as {
            data?: { deviceId?: string; mode?: string };
          })
        : null;
      const deviceId = desktopPayload?.data?.deviceId;
      if (deviceId && desktopPayload?.data?.mode === "online") {
        const heartbeat = await fetch(`${getApiBaseUrl()}/devices/heartbeat`, {
          method: "POST",
          headers: {
            Authorization: `${session.tokens.tokenType} ${session.tokens.accessToken}`,
            "Content-Type": "application/json",
            "x-mazetto-device-id": deviceId,
          },
          body: JSON.stringify({}),
        });
        if (heartbeat.status === 404) return "/device-enrollment";
      }
    } catch {
      // A gateway or network failure cannot prove that this device is unregistered.
    }
  }

  if (fallbackRedirect !== "/shift" || !canAccessStaffWorkspace(session.user, "/pos")) {
    return fallbackRedirect;
  }

  try {
    const response = await fetch(`${getApiBaseUrl()}/cash-register/shift`, {
      headers: {
        Authorization: `${session.tokens.tokenType} ${session.tokens.accessToken}`,
      },
    });
    const payload =
      (await response.json()) as ApiEnvelope<CurrentShiftResponse>;

    return response.ok && payload.success && payload.data?.status === "OPEN"
      ? "/pos"
      : "/shift";
  } catch {
    return "/shift";
  }
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);

  if (!value) {
    throw new Error("useAuth must be used inside AuthProvider");
  }

  return value;
}
