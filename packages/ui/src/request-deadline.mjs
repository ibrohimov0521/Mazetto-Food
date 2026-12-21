// AbortController works on older WebViews which lack the AbortSignal statics.
/** @param {number} timeoutMs @param {AbortSignal | null} [parent] */
export function createRequestDeadline(timeoutMs, parent) {
  const controller = new AbortController();
  let timer;
  let expired = false;
  const cancelFromParent = () => controller.abort(parent?.reason);
  function dispose() {
    clearTimeout(timer);
    parent?.removeEventListener("abort", cancelFromParent);
    controller.signal.removeEventListener("abort", dispose);
  }
  if (parent?.aborted) cancelFromParent();
  else {
    controller.signal.addEventListener("abort", dispose, { once: true });
    parent?.addEventListener("abort", cancelFromParent, { once: true });
    timer = setTimeout(() => {
      expired = true;
      controller.abort(new DOMException("Request timed out", "TimeoutError"));
    }, timeoutMs);
  }
  return { signal: controller.signal, dispose, timedOut: () => expired };
}

/** For fetch entry points which must leave the deadline active for response streaming.
 * @param {number} timeoutMs @param {AbortSignal | null} [parent]
 */
export function requestSignal(timeoutMs, parent) {
  if (typeof AbortSignal.timeout === "function" && (!parent || typeof AbortSignal.any === "function")) {
    const deadline = AbortSignal.timeout(timeoutMs);
    return parent ? AbortSignal.any([parent, deadline]) : deadline;
  }
  return createRequestDeadline(timeoutMs, parent).signal;
}
