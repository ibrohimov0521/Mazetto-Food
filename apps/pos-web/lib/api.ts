"use client";

import { getApiBaseUrl, getStaffLoginApiBaseUrl, getStaffSessionApiBaseUrl, type AuthSession } from "./auth";
import {
  getApiFreshnessScope,
  recordApiResponseFreshness,
} from "./offline-freshness.mjs";
import { withApiErrorReference } from "./api-error-reference.mjs";
import { readSession, writeSession } from "./session";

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
let refreshInFlight: Promise<AuthSession | null> | null = null;

export async function apiFetch<T>(
  path: string,
  init?: RequestInit,
  options?: { liveOnly?: boolean },
): Promise<T> {
  const panelPath =
    typeof window === "undefined" ? null : window.location.pathname;
  const session = readSession();
  const freshnessScope = getApiFreshnessScope(session?.user ?? null);
  const response = await requestWithRefreshedSession(path, init, session, !options?.liveOnly);
  const desktopSource = response.headers.get("X-Mazetto-Desktop");
  if (options?.liveOnly && desktopSource && desktopSource !== "online") {
    throw new ApiRequestError("Server tasdig‘i olinmadi.", 503);
  }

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
    { cache: "no-store", signal: AbortSignal.timeout(15000) },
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
  if (response.status === 401 && session) {
    const refreshed = await refreshSession(session);
    if (!refreshed) throw new SessionExpiredError();
    response = await requestWithSession(path, init, refreshed, allowDesktopJsonFallback, baseUrl);
    if (response.status === 401) {
      writeSession(null);
      throw new SessionExpiredError();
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
  headers.set("Content-Type", "application/json");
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
    const desktopApi = window.mazettoDesktop?.api;
    if (!desktopApi || !allowDesktopJsonFallback) throw error;
    const body = typeof init?.body === "string" ? init.body : undefined;
    const nativeResponse = await desktopApi.request({
      path,
      method: init?.method ?? "GET",
      ...(body ? { body } : {}),
      headers: Object.fromEntries(headers.entries()),
    });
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

async function refreshSession(
  session: AuthSession,
): Promise<AuthSession | null> {
  refreshInFlight ??= performRefresh(session).finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

async function performRefresh(
  session: AuthSession,
): Promise<AuthSession | null> {
  /*
   * Boshqa bir so'rov biz kutayotgan vaqtda yangilab ulgurgan bo'lishi mumkin.
   * Saqlangan token o'zgargan bo'lsa, uni ishlatamiz.
   */
  const current = readSession();

  if (current && current.tokens.accessToken !== session.tokens.accessToken) {
    return current;
  }

  let response: Response;

  try {
    response = await requestWithSession(
      "/auth/refresh",
      {
        method: "POST",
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
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      writeSession(null);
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

