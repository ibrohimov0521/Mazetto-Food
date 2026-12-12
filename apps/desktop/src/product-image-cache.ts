import type { Session, WebContents, WebRequestFilter, OnBeforeRequestListenerDetails } from "electron";

/**
 * Use Chromium's existing disk cache, including stale entries, only for the
 * public, immutable product uploads produced by the backend. The revisioned
 * upload URL and selected optimizer dimensions stay part of the cache key.
 */
export const productOptimizerOrigin = "https://pos.mazettofood.uz";
export const publicProductMediaOrigin = "https://media.mazettofood.uz";

const uploadPath = /^\/tenants\/[A-Za-z0-9_-]{1,80}\/products\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:avif|gif|jpe?g|png|webp)$/i;
const widths = new Set(["96", "192", "256", "320", "384", "480", "512", "640", "768", "1024", "1280", "1600"]);
const cashierWidths = new Set(["192", "384"]);
const safeMime = /^image\/(?:avif|gif|jpeg|png|webp)(?:\s*;|$)/i;
export const productImageCacheScheme = "mazetto-catalog-image";

type HeadersMap = Record<string, string[]>;
type ImageHeaders = {
  url: string;
  method: string;
  resourceType: string;
  statusCode: number;
  responseHeaders?: HeadersMap | undefined;
};

function header(headers: HeadersMap, name: string): string {
  return Object.entries(headers)
    .filter(([key]) => key.toLowerCase() === name)
    .flatMap(([, values]) => values).join(",");
}

export function optimizableImmutableProduct(
  requestUrl: string,
  optimizerOrigin = productOptimizerOrigin,
  mediaOrigin = publicProductMediaOrigin,
): boolean {
  try {
    const url = new URL(requestUrl);
    if (url.origin !== optimizerOrigin || url.username || url.password || url.hash ||
        url.pathname !== "/_next/image" || url.searchParams.size !== 3) return false;
    const width = url.searchParams.get("w") ?? "";
    const quality = url.searchParams.get("q");
    if (!(quality === "75" ? widths.has(width) : quality === "52" && cashierWidths.has(width))) return false;
    const source = new URL(url.searchParams.get("url") ?? "");
    return source.origin === mediaOrigin && !source.username && !source.password && !source.search &&
      !source.hash && uploadPath.test(source.pathname);
  } catch {
    return false;
  }
}

export function isPublicProductImageResponse(
  request: ImageHeaders,
  optimizerOrigin = productOptimizerOrigin,
  mediaOrigin = publicProductMediaOrigin,
): boolean {
  const headers = request.responseHeaders;
  if (!headers || request.method !== "GET" || request.resourceType !== "image" || request.statusCode !== 200 ||
      !optimizableImmutableProduct(request.url, optimizerOrigin, mediaOrigin) ||
      !safeMime.test(header(headers, "content-type")) ||
      header(headers, "set-cookie") || header(headers, "www-authenticate") ||
      /(?:^|,)\s*(?:\*|authorization|cookie)\s*(?:,|$)/i.test(header(headers, "vary"))) return false;
  const directives = header(headers, "cache-control").split(",").map((part) => part.trim().toLowerCase());
  if (!directives.includes("public") || directives.some((directive) =>
    /^(?:no-cache|no-store|private)(?:\s*=|$)/.test(directive))) return false;
  return true;
}

export function immutableProductImageRedirect(
  details: Pick<OnBeforeRequestListenerDetails, "url" | "method" | "resourceType">,
  optimizerOrigin = productOptimizerOrigin,
  mediaOrigin = publicProductMediaOrigin,
): string | undefined {
  if (details.method !== "GET" || details.resourceType !== "image" ||
      !optimizableImmutableProduct(details.url, optimizerOrigin, mediaOrigin)) return undefined;
  const safeUrl = new URL(productImageCacheScheme + "://product/");
  safeUrl.searchParams.set("url", details.url);
  return safeUrl.href;
}

export function ensureImmutableProductImageProtocol(
  currentSession: Session,
  optimizerOrigin = productOptimizerOrigin,
  mediaOrigin = publicProductMediaOrigin,
): void {
  if (currentSession.protocol.isProtocolHandled(productImageCacheScheme)) return;
  currentSession.protocol.handle(productImageCacheScheme, async (request) => {
    const cacheUrl = new URL(request.url);
    const optimizerUrl = cacheUrl.searchParams.get("url");
    if (request.method !== "GET" || cacheUrl.host !== "product" || cacheUrl.pathname !== "/" ||
        cacheUrl.username || cacheUrl.password || cacheUrl.hash ||
        cacheUrl.searchParams.size !== 1 || !optimizerUrl ||
        !optimizableImmutableProduct(optimizerUrl, optimizerOrigin, mediaOrigin)) {
      return new Response(null, { status: 403 });
    }
    try {
      // The upstream URL includes the immutable image revision and resize
      // parameters. force-cache permits a stale entry for this exact asset,
      // and uses Chromium's existing bounded on-disk cache, not a new store.
      const response = await currentSession.fetch(optimizerUrl, {
        credentials: "omit",
        headers: { Accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8" },
        redirect: "error",
        cache: "force-cache",
        signal: AbortSignal.timeout(8_000),
      });
      const headers = Object.fromEntries([...response.headers].map(([key, value]) => [key, [value]]));
      if (!isPublicProductImageResponse({
        url: optimizerUrl, method: "GET", resourceType: "image",
        statusCode: response.status, responseHeaders: headers,
      }, optimizerOrigin, mediaOrigin)) {
        await response.body?.cancel();
        return new Response(null, { status: 404 });
      }
      return new Response(response.body, {
        headers: {
          "Content-Type": response.headers.get("content-type")!,
          "Cache-Control": "no-store",
        },
      });
    } catch {
      return new Response(null, { status: 503 });
    }
  });
}

export function installImmutableProductImageCache(
  contents: WebContents,
  rendererOrigin: string,
): void {
  const id = contents.id;
  ensureImmutableProductImageProtocol(contents.session);
  const filter: WebRequestFilter = { urls: [productOptimizerOrigin + "/_next/image*"] };
  contents.session.webRequest.onBeforeRequest(filter, (details, callback) => {
    let redirectURL: string | undefined;
    if (details.webContentsId === id && !contents.isDestroyed() && details.frame) {
      try {
        if (new URL(details.frame.url).origin === rendererOrigin) {
          redirectURL = immutableProductImageRedirect(details);
        }
      } catch { /* A detached frame cannot nominate an image. */ }
    }
    callback(redirectURL ? { redirectURL } : {});
  });
}
