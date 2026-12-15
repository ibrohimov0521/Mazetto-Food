import { apiFetch } from "./api";

type CourierRequestInit = Omit<RequestInit, "signal"> & {
  signal?: AbortSignal;
  timeoutMs?: number;
};

// Older Android System WebView implements AbortController, but not the
// newer AbortSignal.any/timeout helpers. Always clean the timer/listener.
export async function withCourierDeadline<T>(
  action: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parent?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort(parent?.reason);
  if (parent?.aborted) cancel();
  else parent?.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(() => controller.abort(new DOMException("Request timed out", "TimeoutError")), timeoutMs);
  try {
    return await action(controller.signal);
  } finally {
    clearTimeout(timeout);
    parent?.removeEventListener("abort", cancel);
  }
}

export function courierRequest<T>(
  path: string,
  { signal, timeoutMs = 12_000, ...init }: CourierRequestInit = {},
): Promise<T> {
  return withCourierDeadline((boundedSignal) => apiFetch<T>(path, { ...init, signal: boundedSignal }), timeoutMs, signal);
}
