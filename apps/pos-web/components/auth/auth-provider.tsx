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
  getPrimaryRedirect,
  type AuthSession,
  type AuthUser,
} from "../../lib/auth";
import {
  hydrateSession,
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
    ) => {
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

      const response = await fetch(`${getApiBaseUrl()}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password }),
        credentials: "include",
      });
      const payload = (await response.json()) as {
        success: boolean;
        data?: AuthSession;
        error?: { message: string };
      };

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.error?.message ?? "Login failed");
      }

      writeSession(payload.data);
      router.replace(await getLoginRedirect(payload.data));
    },
    [router],
  );

  const logout = useCallback(async () => {
    const refreshToken = session?.tokens.refreshToken;

    if (session) {
      await fetch(`${getApiBaseUrl()}/auth/logout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(refreshToken ? { refreshToken } : {}),
        credentials: "include",
      }).catch(() => undefined);
    }

    // Sessiyani tozalash login'ga yo'naltirishni ham ishga tushiradi (yuqoridagi subscribe).
    writeSession(null);
  }, [session]);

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
