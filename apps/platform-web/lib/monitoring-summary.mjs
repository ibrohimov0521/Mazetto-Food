/** A tenant may have several monitor endpoints; its scoped queue is counted once. */
export function summarizeKitchenQueue(sites) {
  const scoped = new Map();
  let complete = true;
  const active = sites.filter(site => site.isActive);
  for (const site of active) {
    if (!site.tenantId) { complete = false; continue; }
    const row = scoped.get(site.tenantId);
    const queue = site.heartbeat?.totals?.kitchenQueue;
    const valid = site.businessDataAvailable && ["ONLINE", "DEGRADED"].includes(site.agentStatus)
      && Number.isSafeInteger(queue) && queue >= 0 && !!site.lastHeartbeatAt;
    if (!row || (valid && (!row.valid || site.lastHeartbeatAt > row.lastHeartbeatAt))) {
      scoped.set(site.tenantId, { valid, lastHeartbeatAt: site.lastHeartbeatAt, queue: valid ? queue : 0 });
    }
  }
  for (const row of scoped.values()) if (!row.valid) complete = false;
  return { complete, queue: [...scoped.values()].reduce((sum, row) => sum + row.queue, 0) };
}
