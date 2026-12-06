/**
 * Repeat an already requested mutation once if its outcome is unknown. The
 * caller must reuse the exact payload and server-enforced idempotency key.
 * @template T
 * @param {() => Promise<T>} send
 * @param {(error: unknown) => boolean} outcomeUnknown
 * @param {() => void} onChecking
 * @returns {Promise<T>}
 */
export async function reconcileMutation(send, outcomeUnknown, onChecking) {
  try {
    return await send();
  } catch (error) {
    if (!outcomeUnknown(error)) throw error;
    onChecking();
    return send();
  }
}

/** @param {unknown} error */
export function mutationOutcomeUnknown(error) {
  if (!(error instanceof Error) || error.name === "SessionExpiredError") return false;
  if (error.name === "ApiRequestError" && "status" in error) {
    // A successful HTTP response with an unusable envelope can also hide a commit.
    const status = Number(error.status);
    return status >= 500 || (status >= 200 && status < 300);
  }
  return error instanceof TypeError ||
    error.name === "AbortError" || error.name === "TimeoutError";
}
