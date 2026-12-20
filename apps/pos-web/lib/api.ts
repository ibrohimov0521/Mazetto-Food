"use client";

import { requestSignal } from "./request-signal.mjs";


import { getApiBaseUrl, getStaffLoginApiBaseUrl, getStaffSessionApiBaseUrl, type AuthSession } from "./auth";
import {
  getApiFreshnessScope,
  recordApiResponseFreshness,
} from "./offline-freshness.mjs";
import { withApiErrorReference } from "./api-error-reference.mjs";
import { adoptRefreshedBrowserSession, readSession, readSessionForRefresh, sameLogin, withStaffBrowserAuthLock, writeSession } from "./session";

/*
 * Backend javob konverti.
 *
 * `message` MASSIV bo'lishi mumkin: `ValidationPipe` har buzilgan maydon
 * uchun alohida satr beradi va `HttpExceptionFilter` ularni o'zgarishsiz
 * uzatadi. Ilgari bu tip `string` deb yozilgan edi — TypeScript xavfsiz
 * deb hisoblardi, `new Error(massiv)` esa xabarlarni VERGUL bilan
 * bo'shliqsiz yopishtirib yuborardi.
 */
type ApiEnvelope<T> = {
  success: boolean;
  data?: T;
  error?: { message: string | string[]; requestId?: string };
};

/** Massiv bo'lsa o'qiladigan qilib birlashtiradi. */
function readEnvelopeMessage(
  message: string | string[] | undefined,
): string | undefined {
  return Array.isArray(message) ? message.join(", ") : message;
}

/**
 * Sessiya tugaganda `apiFetch` shu xatoni tashlaydi.
 * Chaqiruvchi buni oddiy xatodan ajratib, login'ga yo'naltirishi mumkin.
 */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

export class SessionExpiredError extends Error {
  constructor(message = "Sessiya muddati tugagan. Qaytadan kiring.") {
    super(message);
    this.name = "SessionExpiredError";
  }
}

export type OfflineQueuedResult = {
  offlineQueued?: boolean;
  queued?: boolean;
  commandId?: string;
  message?: string;
};

export function isOfflineQueuedResult(
  value: unknown,
): value is OfflineQueuedResult {
  return Boolean(
    value &&
      typeof value === "object" &&
      ((value as OfflineQueuedResult).offlineQueued === true ||
        (value as OfflineQueuedResult).queued === true),
  );
}

/*
 * Backend `/auth/refresh` refresh tokenni AYLANTIRADI — eski token darhol
 * yaroqsiz bo'ladi. Shuning uchun bir vaqtda faqat bitta yangilash bo'lishi shart:
 * parallel 401 lar bitta va'daga qo'shiladi.
 */
const refreshInFlight = new Map<string, Promise<AuthSession | null>>();
// Publishing a rotated token rerenders subscribed panels. If those new reads
// also return 401 before the token has worked, do not start another rotation.
let refreshedTokenAwaitingAcceptance: string | null = null;


export async function apiFetch<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const panelPath =
    typeof window === "undefined" ? null : window.location.pathname;
  const session = readSession();
  const freshnessScope = getApiFreshnessScope(session?.user ?? null);
  const response = await requestWithRefreshedSession(path, init, session);

  if ((init?.method ?? "GET").toUpperCase() === "GET") {
    recordApiResponseFreshness(
      path,
      response.headers.get("X-Mazetto-Desktop") ?? "online",
      response.headers.get("X-Mazetto-Cached-At"),
      panelPath,
      freshnessScope,
    );
  }

  const payload = await parseEnvelope<T>(response);

  if (!response.ok || !payload.success || payload.data === undefined) {
    const message =
      readEnvelopeMessage(payload.error?.message) ?? "Request failed";
    const requestId = payload.error?.requestId;
    throw new ApiRequestError(
      withApiErrorReference(message, response.status, requestId),
      response.status,
      requestId,
    );
  }

  return payload.data;
}

/** Binary downloads are never served through the Desktop JSON bridge. */
export async function downloadAndroidPreview(): Promise<Blob> {
  const session = readSession();
  if (!session) throw new SessionExpiredError();
  const response = await requestWithRefreshedSession(
    "/staff-apps/android/preview.apk",
    { cache: "no-store", signal: requestSignal(15000) },
    session,
    false,
    getStaffLoginApiBaseUrl(),
  );
  if (response.status === 403) throw new ApiRequestError("APK olish uchun admin ruxsati kerak.", 403);
  if (response.status !== 200 ||
      response.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
        "application/vnd.android.package-archive") {
    throw new ApiRequestError("Android sinov APK’ni yuklab bo‘lmadi. Qayta urining.", response.status);
  }

  const bytes = await response.blob();
  if (!bytes.size) throw new ApiRequestError("Yuklamada APK topilmadi. Qayta urining.", 200);
  return bytes;
}

async function requestWithRefreshedSession(
  path: string,
  init: RequestInit | undefined,
  session: AuthSession | null,
  allowDesktopJsonFallback = true,
  baseUrl = getApiBaseUrl(),
): Promise<Response> {
  let response = await requestWithSession(path, init, session, allowDesktopJsonFallback, baseUrl);
  if (session && refreshedTokenAwaitingAcceptance === session.tokens.accessToken) {
    if (response.status === 401) {
      refreshedTokenAwaitingAcceptance = null;
      clearSessionIfCurrent(session);
      throw sessionErrorIfSuperseded(session);
    }
    if (response.ok || response.status === 403) refreshedTokenAwaitingAcceptance = null;
  }
  if (response.status === 401 && session) {
    const refreshed = await refreshSession(session);
    if (!refreshed) throw sessionErrorIfSuperseded(session);
    const latest = readSessionForRefresh();
    if (!latest || !sameLogin(refreshed, latest)) throw sessionErrorIfSuperseded(refreshed);
    response = await requestWithSession(path, init, refreshed, allowDesktopJsonFallback, baseUrl);
    if (refreshedTokenAwaitingAcceptance === refreshed.tokens.accessToken &&
        (response.ok || response.status === 401 || response.status === 403)) {
      refreshedTokenAwaitingAcceptance = null;
    }
    if (response.status === 401) {
      clearSessionIfCurrent(refreshed);
      throw sessionErrorIfSuperseded(refreshed);
    }
  }
  return response;
}

async function requestWithSession(
  path: string,
  init: RequestInit | undefined,
  session: AuthSession | null,
  allowDesktopJsonFallback = true,
  baseUrl = getApiBaseUrl(),
): Promise<Response> {
  const headers = new Headers(init?.headers);
  const isMultipart = typeof FormData !== "undefined" && init?.body instanceof FormData;
  if (isMultipart) headers.delete("Content-Type");
  else headers.set("Content-Type", "application/json");
  if (session) {
    headers.set(
      "Authorization",
      `${session.tokens.tokenType} ${session.tokens.accessToken}`,
    );
  }
  const request: RequestInit = {
    ...init,
    headers,
    credentials: "include",
  };

  try {
    return await fetch(`${baseUrl}${path}`, request);
  } catch (error) {
    // Cancellation/timeout is not a transport failover signal. In particular,
    // do not send another copy of a possibly in-flight payment or order.
    if (init?.signal?.aborted) throw init.signal.reason ?? error;
    const desktopApi = window.mazettoDesktop?.api;
    if (!desktopApi || !allowDesktopJsonFallback || isMultipart) throw error;
    const body = typeof init?.body === "string" ? init.body : undefined;
    const nativeResponse = await waitForNativeResponse(desktopApi.request({
      path,
      method: init?.method ?? "GET",
      ...(body ? { body } : {}),
      headers: Object.fromEntries(headers.entries()),
    }), init?.signal);
    const responseHeaders = new Headers({
      "Content-Type": nativeResponse.contentType,
    });
    if (nativeResponse.desktopSource) {
      responseHeaders.set("X-Mazetto-Desktop", nativeResponse.desktopSource);
    }
    if (nativeResponse.cachedAt) {
      responseHeaders.set("X-Mazetto-Cached-At", nativeResponse.cachedAt);
    }
    return new Response(nativeResponse.body, {
      headers: responseHeaders,
      status: nativeResponse.status,
    });
  }
}

function waitForNativeResponse<T>(
  pending: Promise<T>,
  signal: AbortSignal | null | undefined,
): Promise<T> {
  if (!signal) return pending;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException("Request aborted", "AbortError"));
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    // IPC cannot be cancelled from this renderer. Its main-process timeout
    // still applies; the caller must stop waiting at its own deadline.
    void pending.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
  });
}

async function refreshSession(
  session: AuthSession,
): Promise<AuthSession | null> {
  const accessToken = session.tokens.accessToken;
  const existing = refreshInFlight.get(accessToken);
  if (existing) return existing;

  const refresh = withStaffBrowserAuthLock(() => performRefresh(session))
    .finally(() => { refreshInFlight.delete(accessToken); });
  refreshInFlight.set(accessToken, refresh);
  return refresh;
}

function sessionErrorIfSuperseded(expected: AuthSession): Error {
  const latest = readSessionForRefresh();
  return latest && (!sameLogin(expected, latest) || latest.tokens.accessToken !== expected.tokens.accessToken)
    ? new ApiRequestError("Sessiya o‘zgardi. Bu oynani yangilang.", 409)
    : new SessionExpiredError();
}

function clearSessionIfCurrent(expected: AuthSession): void {
  const latest = readSessionForRefresh();
  if (latest && sameLogin(expected, latest) &&
    latest.tokens.accessToken === expected.tokens.accessToken) writeSession(null);
}

function useRefreshSnapshot(
  original: AuthSession, snapshot: AuthSession | null,
): AuthSession | null {
  if (!snapshot || !sameLogin(original, snapshot)) return null;
  if (typeof window !== "undefined" && !window.mazettoDesktop?.session) {
    adoptRefreshedBrowserSession(snapshot);
  }
  return snapshot;
}

async function performRefresh(session: AuthSession): Promise<AuthSession | null> {
  const current = readSessionForRefresh();
  if (!current || !sameLogin(session, current)) return null;
  if (current.tokens.accessToken !== session.tokens.accessToken) {
    return useRefreshSnapshot(session, current);
  }

  let response: Response;
  // AbortController is supported by WebViews even when AbortSignal.timeout is not.
  const controller = window.mazettoDesktop?.session ? undefined : new AbortController();
  const deadline = controller ? window.setTimeout(() => controller.abort(), 12_000) : undefined;

  try {
    response = await requestWithSession(
      "/auth/refresh",
      {
        method: "POST",
        ...(controller ? { signal: controller.signal } : {}),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          session.tokens.refreshToken
            ? { refreshToken: session.tokens.refreshToken }
            : {},
        ),
      },
      null,
      true,
      getStaffSessionApiBaseUrl(session),
    );
  } catch {
    throw new ApiRequestError("Serverga ulanib bo'lmadi. Qayta urinib ko'ring.", 503);
  } finally {
    if (deadline !== undefined) window.clearTimeout(deadline);
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      const latest = readSessionForRefresh();
      if (latest && latest.tokens.accessToken !== session.tokens.accessToken) {
        return useRefreshSnapshot(session, latest);
      }
      clearSessionIfCurrent(session);
      return null;
    }
    throw new ApiRequestError("Sessiyani hozir yangilab bo'lmadi. Qayta urinib ko'ring.", response.status);
  }

  const payload = await parseEnvelope<AuthSession>(response);

  if (!payload.success || !payload.data) {
    throw new ApiRequestError("Serverdan kutilgan javob kelmadi. Qayta urinib ko‘ring.", 502);
  }

  const refreshed: AuthSession = {
    ...payload.data,
    ...(session.staffAuthSameOrigin === true ? { staffAuthSameOrigin: true } : {}),
  };
  const latest = readSessionForRefresh();
  if (!latest || !sameLogin(session, latest)) return null;
  if (latest.tokens.accessToken !== session.tokens.accessToken) {
    return useRefreshSnapshot(session, latest);
  }
  // The shared cookie may have been replaced by login in another tab.
  if (!sameLogin(session, refreshed)) return null;
  refreshedTokenAwaitingAcceptance = refreshed.tokens.accessToken;
  writeSession(refreshed);

  return refreshed;
}

async function parseEnvelope<T>(response: Response): Promise<ApiEnvelope<T>> {
  try {
    return (await response.json()) as ApiEnvelope<T>;
  } catch {
    return {
      success: false,
      error: {
        message: response.ok
          ? "Server javobini o'qib bo'lmadi."
          : `Server xatosi: ${response.status}`,
      },
    };
  }
}

