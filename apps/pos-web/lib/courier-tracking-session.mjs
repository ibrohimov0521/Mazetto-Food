const SEND_INTERVAL_MS = 9000;
const MAX_SAMPLE_AGE_MS = 20_000;

/**
 * Coordinates eligible for one foreground update. Do not reuse stale or future
 * fixes: a successful HTTP request must not make an old GPS fix look fresh.
 * @param {GeolocationPosition} position
 * @param {number} now
 */
export function courierTrackingFix({ coords, timestamp }, now) {
  const { latitude, longitude, accuracy } = coords;
  if (!Number.isFinite(timestamp) || timestamp > now + 3000 ||
      now - timestamp > MAX_SAMPLE_AGE_MS ||
      !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180) return null;
  return {
    latitude,
    longitude,
    ...(Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= 100_000
      ? { accuracyMeters: accuracy }
      : {}),
  };
}

/**
 * Owns one explicit share attempt. A restart always requires a new instance.
 * Session IDs make a late PATCH or DELETE harmless after an explicit stop.
 * @param {{
 *   start: () => Promise<{sessionId: string}>,
 *   send: (sample: {sessionId: string, latitude: number, longitude: number, accuracyMeters?: number}) => Promise<{updatedAt: string}>,
 *   clear: (sessionId: string) => Promise<unknown>,
 *   visible: () => boolean,
 *   now?: () => number,
 *   delivered: (updatedAt: string) => void,
 *   failed: (error: unknown) => void
 * }} conversation
 */
export function createCourierTrackingSession({
  start, send, clear, visible, now = Date.now, delivered, failed,
}) {
  /** @type {Promise<{sessionId: string}> | null} */
  let opening = null;
  /** @type {string | null} */
  let sessionId = null;
  let stopped = false;
  let sending = false;
  let nextSendAt = 0;
  let lastDeliveredFix = Number.NEGATIVE_INFINITY;
  /** @type {Promise<void> | null} */
  let stopping = null;

  return {
    /** @param {GeolocationPosition} position */
    async publish(position) {
      if (stopped || sending || !visible() || now() < nextSendAt ||
          position.timestamp <= lastDeliveredFix || !courierTrackingFix(position, now())) return;
      sending = true;
      nextSendAt = now() + SEND_INTERVAL_MS;
      try {
        if (!sessionId) {
          opening = start();
          const opened = await opening;
          if (!opened.sessionId) throw new Error("Tracking session missing");
          sessionId = opened.sessionId;
        }
        if (stopped || !visible()) return;
        const sample = courierTrackingFix(position, now());
        if (!sample) return;
        const result = await send({ sessionId, ...sample });
        if (!stopped) {
          lastDeliveredFix = position.timestamp;
          delivered(result.updatedAt);
        }
      } catch (error) {
        if (!stopped) failed(error);
      } finally {
        sending = false;
      }
    },

    stop() {
      if (stopping) return stopping;
      stopped = true;
      stopping = (async () => {
        const id = sessionId ?? (await opening?.catch(() => null))?.sessionId;
        if (id) await clear(id);
      })();
      return stopping;
    },
  };
}

/**
 * Tracks every eligible order without binding sharing to its visible list row.
 * A lost/expired session does not restart until the order leaves eligibility
 * or the dashboard is entered again, avoiding a fight between two devices.
 * @template {{publish: (position: GeolocationPosition) => Promise<void>, stop: () => Promise<void>}} Session
 * @param {(orderId: string) => Session} open
 */
export function createCourierTrackingGroup(open) {
  /** @type {Set<string>} */
  let eligible = new Set();
  /** @type {Set<string>} */
  const rejected = new Set();
  /** @type {Map<string, Session>} */
  const sessions = new Map();
  /** @type {Map<string, Promise<void>>} */
  const clearing = new Map();
  /** @param {string} orderId */
  function close(orderId) {
    const session = sessions.get(orderId);
    if (!session) return;
    sessions.delete(orderId);
    const pending = session.stop().catch(() => {}).finally(() => {
      if (clearing.get(orderId) === pending) clearing.delete(orderId);
    });
    clearing.set(orderId, pending);
  }
  return {
    /** @param {string[]} orderIds */
    setEligible(orderIds) {
      const next = new Set(orderIds);
      for (const id of eligible) if (!next.has(id)) close(id);
      for (const id of rejected) if (!next.has(id)) rejected.delete(id);
      eligible = next;
    },
    /** @param {string} id */
    eligible(id) { return eligible.has(id) && !rejected.has(id); },
    /** @param {string} id */
    reject(id) { rejected.add(id); close(id); },
    /** @param {GeolocationPosition} position */
    publish(position) {
      for (const id of eligible) {
        if (rejected.has(id) || clearing.has(id)) continue;
        let session = sessions.get(id);
        if (!session) {
          session = open(id);
          sessions.set(id, session);
        }
        void session.publish(position);
      }
    },
    stop() {
      // Background suspension does not authorize restarting rejected orders.
      for (const id of sessions.keys()) close(id);
    },
    count() {
      return eligible.size - rejected.size;
    },
  };
}
