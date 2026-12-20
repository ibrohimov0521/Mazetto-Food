import { apiFetch } from "../../lib/api";

type CourierRequest = RequestInit & { timeoutMs?: number };

// Android System WebView can support AbortController without the static
// AbortSignal helpers. Keep cancellation and the deadline on one controller.
export async function withCourierDeadline<T>(
  start: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parent?: AbortSignal | null,
): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (parent?.aborted) cancel();
  else parent?.addEventListener("abort", cancel, { once: true });
  const timer = window.setTimeout(cancel, timeoutMs);
  try {
    return await start(controller.signal);
  } finally {
    window.clearTimeout(timer);
    parent?.removeEventListener("abort", cancel);
  }
}

export function courierFetch<T>(
  path: string,
  { timeoutMs = 12000, signal: parent, ...options }: CourierRequest = {},
): Promise<T> {
  return withCourierDeadline(
    (signal) => apiFetch<T>(path, { ...options, signal }),
    timeoutMs,
    parent,
  );
}
