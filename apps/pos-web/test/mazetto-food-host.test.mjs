import assert from "node:assert/strict";
import test from "node:test";
import {
  getMazettoFoodApiBaseUrl,
  isMazettoFoodHost,
  resolveStaffRestBase,
} from "../lib/mazetto-food-host.mjs";

test("recognizes the restaurant root and its subdomains", () => {
  for (const hostname of [
    "mazettofood.uz",
    "www.mazettofood.uz",
    "pos.mazettofood.uz",
    "api.mazettofood.uz",
    "MAZETTOFOOD.UZ.",
  ]) {
    assert.equal(isMazettoFoodHost(hostname), true, hostname);
  }
});

test("does not treat lookalike external domains as restaurant hosts", () => {
  for (const hostname of ["", "evilmazettofood.uz", "mazettofood.uz.attacker.test"]) {
    assert.equal(isMazettoFoodHost(hostname), false, hostname);
  }
});

test("uses the verified restaurant API host on production app domains", () => {
  for (const hostname of [
    "mazettofood.uz",
    "www.mazettofood.uz",
    "pos.mazettofood.uz",
    "POS.MAZETTOFOOD.UZ.",
  ]) {
    assert.equal(
      getMazettoFoodApiBaseUrl(hostname),
      "https://api.mazettofood.uz/api/v1",
      hostname,
    );
  }
  assert.equal(getMazettoFoodApiBaseUrl("kitchen.mazettofood.uz"), null);
  assert.equal(getMazettoFoodApiBaseUrl("pos.example.test"), null);
});

test("Mazetto subdomains use same-origin API proxy so tenant Host is preserved", () => {
  assert.equal(isMazettoFoodHost("oqtepa.mazetto.uz"), true);
  assert.equal(getMazettoFoodApiBaseUrl("oqtepa.mazetto.uz"), null);
});

test("browser REST uses the current supported domain, desktop keeps its API transport", () => {
  const web = { production: true, desktop: false, configuredUrl: "https://api.example.invalid/api/v1" };
  assert.equal(resolveStaffRestBase({ ...web, hostname: "pos.mazettofood.uz" }), "/api/v1");
  assert.equal(resolveStaffRestBase({ ...web, hostname: "pos.best.mazetto.uz" }), "/api/v1");
  assert.equal(resolveStaffRestBase({ ...web, hostname: "example.invalid" }), web.configuredUrl);
  assert.equal(resolveStaffRestBase({ ...web, hostname: "pos.mazettofood.uz", desktop: true }), "https://api.mazettofood.uz/api/v1");
  assert.equal(resolveStaffRestBase({ ...web, hostname: "127.0.0.1", desktop: true }), "http://127.0.0.1:7359/api/v1");
});
