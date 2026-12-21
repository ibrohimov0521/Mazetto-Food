import { createRequestDeadline } from "@mazetto/ui/request-deadline";
import { apiFetch } from "../../lib/api";

type CourierRequest = RequestInit & { timeoutMs?: number };

// Android System WebView can support AbortController without the static
// AbortSignal helpers. Keep cancellation and the deadline on one controller.
export async function withCourierDeadline<T>(
  start: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parent?: AbortSignal | null,
): Promise<T> {
  const deadline = createRequestDeadline(timeoutMs, parent);
  try {
    return await start(deadline.signal);
  } finally {
    deadline.dispose();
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
