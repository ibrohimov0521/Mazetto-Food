// Older Android WebViews have AbortController without the static signal helpers.
// Keep the deadline and parent abort active on those versions as well.
/** @param {number} timeoutMs @param {AbortSignal | null} [parent] */
export function requestSignal(timeoutMs, parent) {
  if (typeof AbortSignal.timeout === "function" &&
      (!parent || typeof AbortSignal.any === "function")) {
    const deadline = AbortSignal.timeout(timeoutMs);
    return parent ? AbortSignal.any([parent, deadline]) : deadline;
  }
  const controller = new AbortController();
  if (parent?.aborted) {
    controller.abort(parent.reason);
    return controller.signal;
  }
  const abortFromParent = () => controller.abort(parent?.reason);
  const timeout = setTimeout(() => controller.abort(new DOMException("Request timed out", "TimeoutError")), timeoutMs);
  controller.signal.addEventListener("abort", () => {
    clearTimeout(timeout);
    parent?.removeEventListener("abort", abortFromParent);
  }, { once: true });
  parent?.addEventListener("abort", abortFromParent, { once: true });
  return controller.signal;
}
