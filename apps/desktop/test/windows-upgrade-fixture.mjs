import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

// These are synthetic records in the disposable runner's existing old-version
// app database. Do not supply a live data directory or real printer.
const localSaleId = "windows-upgrade-fixture-sale";
const printerSetting = JSON.stringify([{
  name: "CI Virtual Receipt Queue", displayName: "CI Virtual Receipt Queue",
  roles: ["RECEIPT"], paperWidthMm: 72,
}]);
const offlineSale = JSON.stringify({
  pathname: "/pos/orders", body: { total: 32000, paymentMode: "LATER" },
  localAggregateId: "local-upgrade-fixture",
});
const expectedSale = { state: "pending", payload_json: offlineSale, attempts: 0 };

function openExisting(userData) {
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.ok(userData);
  const file = join(userData, "runtime", "mazetto-desktop.sqlite");
  assert.ok(existsSync(file), "the installed previous version did not open its actual SQLite data");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout = 5000");
  return db;
}

export function seedUpgradeFixture(userData) {
  const db = openExisting(userData);
  const now = new Date().toISOString();
  try {
    db.exec("BEGIN IMMEDIATE");
    db.prepare("INSERT INTO desktop_meta(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at")
      .run("system_printers", printerSetting, now);
    db.prepare(`
      INSERT INTO mutation_outbox(id,idempotency_key,command_type,aggregate_type,aggregate_id,
        actor_id,branch_id,auth_scope,payload_json,state,attempts,next_attempt_at,created_at)
      VALUES(?,?,'pos.order.create','order','local-upgrade-fixture',
        'fixture-actor','fixture-branch','never-sync-fixture',?,'pending',0,'2099-01-01T00:00:00.000Z',?)
    `).run(localSaleId, localSaleId, offlineSale, now);
    db.exec("COMMIT");
  } finally {
    db.close();
  }
}

export function assertUpgradeFixture(userData) {
  const db = openExisting(userData);
  try {
    assert.equal(db.prepare("SELECT value FROM desktop_meta WHERE key='system_printers'").get()?.value, printerSetting);
    const sale = db.prepare("SELECT state,payload_json,attempts FROM mutation_outbox WHERE id=?").get(localSaleId);
    assert.deepEqual(sale && { ...sale }, expectedSale);
  } finally {
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv[2], "--verify");
  assertUpgradeFixture(process.argv[3]);
}
