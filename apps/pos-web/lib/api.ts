"use client";

import { getApiBaseUrl, type AuthSession } from "./auth";
import {
  getApiFreshnessScope,
  recordApiResponseFreshness,
} from "./offline-freshness.mjs";
import { staffErrorMessage } from "./staff-error-message.mjs";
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
    readonly apiMessage?: string,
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
): Promise<T> {
  const panelPath =
    typeof window === "undefined" ? null : window.location.pathname;
  const session = readSession();
  const freshnessScope = getApiFreshnessScope(session?.user ?? null);
  let response = await requestWithSession(path, init, session);

  if (response.status === 401 && session && path !== "/auth/login") {
    const refreshed = await refreshSession(session);

    if (!refreshed) {
      throw new SessionExpiredError();
    }

    response = await requestWithSession(path, init, refreshed);

    if (response.status === 401) {
      // Yangi token ham rad etildi — sessiya haqiqatan tugagan
      // (rol o'zgargan, bloklangan yoki parol reset qilingan).
      writeSession(null);
      throw new SessionExpiredError();
    }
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
    const apiMessage = readEnvelopeMessage(payload.error?.message);
    const message = staffErrorMessage(payload.error?.message, { status: response.status, login: path === "/auth/login" });
    const requestId = payload.error?.requestId;
    throw new ApiRequestError(
      withApiErrorReference(message, response.status, requestId),
      response.status,
      requestId,
      apiMessage,
    );
  }

  return payload.data;
}

async function requestWithSession(
  path: string,
  init: RequestInit | undefined,
  session: AuthSession | null,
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
    return await fetch(`${getApiBaseUrl()}${path}`, request);
  } catch (error) {
    const desktopApi = window.mazettoDesktop?.api;
    if (!desktopApi || init?.signal?.aborted) {
      const message = error instanceof TypeError && !init?.signal?.aborted ? "Failed to fetch" : error;
      throw new ApiRequestError(staffErrorMessage(message), 0);
    }
    const body = typeof init?.body === "string" ? init.body : undefined;
    const nativeResponse = await desktopApi.request({
      path,
      method: init?.method ?? "GET",
      ...(body ? { body } : {}),
      headers: Object.fromEntries(headers.entries()),
    }).catch((nativeError: unknown) => {
      throw new ApiRequestError(staffErrorMessage(nativeError), 0);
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
    );
  } catch {
    // Tarmoq uzilishi — sessiyani o'chirmaymiz, keyingi urinishda tiklanishi mumkin.
    return null;
  }

  if (!response.ok) {
    writeSession(null);
    return null;
  }

  const payload = await parseEnvelope<AuthSession>(response);

  if (!payload.success || !payload.data) {
    writeSession(null);
    return null;
  }

  writeSession(payload.data);

  return payload.data;
}

async function parseEnvelope<T>(response: Response): Promise<ApiEnvelope<T>> {
  try {
    const payload: unknown = await response.json();
    if (payload && typeof payload === "object" && "success" in payload) return payload as ApiEnvelope<T>;
    throw new Error("Invalid API envelope");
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

