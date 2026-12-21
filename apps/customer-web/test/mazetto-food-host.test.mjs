import assert from "node:assert/strict";
import test from "node:test";
import {
  getMazettoFoodCustomerApiBaseUrl,
  isMazettoFoodHost,
  resolveCustomerApiRequestUrl,
} from "../lib/mazetto-food-host.mjs";

test("production customer domains use the verified restaurant API host", () => {
  for (const hostname of [
    "mazettofood.uz",
    "www.mazettofood.uz",
    "WWW.MAZETTOFOOD.UZ.",
  ]) {
    assert.equal(
      getMazettoFoodCustomerApiBaseUrl(hostname),
      "https://api.mazettofood.uz/api/v1",
      hostname,
    );
  }
});

test("restaurant host checks reject suffix lookalikes", () => {
  assert.equal(isMazettoFoodHost("mazettofood.uz"), true);
  assert.equal(isMazettoFoodHost("shop.mazettofood.uz"), true);
  assert.equal(isMazettoFoodHost("mazettofood.uz.attacker.test"), false);
  assert.equal(isMazettoFoodHost("notmazettofood.uz"), false);
  assert.equal(
    getMazettoFoodCustomerApiBaseUrl("shop.mazettofood.uz"),
    null,
  );
});

test("Mazetto restaurant subdomains use same-origin tenant API proxy", () => {
  assert.equal(isMazettoFoodHost("www.oqtepa.mazetto.uz"), true);
  assert.equal(
    getMazettoFoodCustomerApiBaseUrl("www.oqtepa.mazetto.uz"),
    null,
  );
});

test("Telegram Mini App uses the storefront origin for every supported operation", () => {
  const direct = "https://api.mazettofood.uz/api/v1";
  for (const action of [
    "menu", "profile/marketing", "cart", "cart/view", "cart/quantity", "checkout/options",
    "checkout/quote", "checkout/confirm", "checkout/orders", "checkout/order", "checkout/tracking",
  ]) {
    const path = "/telegram/mini-app/" + action;
    assert.equal(resolveCustomerApiRequestUrl(path, direct), "/api/v1" + path);
  }
  for (const path of [
    "/customer/menu/products", "/telegram/mini-app/other", "/telegram/webhook",
  ]) {
    assert.equal(resolveCustomerApiRequestUrl(path, direct), direct + path);
  }
});

test("code requests avoid cross-origin preflight without moving the session cookie", () => {
  const api = "https://api.mazettofood.uz/api/v1";
  const request = "/customer/auth/request-code";
  assert.equal(resolveCustomerApiRequestUrl(request, api), "/api/v1" + request);
  assert.equal(resolveCustomerApiRequestUrl(request, "/api/v1"), "/api/v1" + request);
  const isolated = "http://localhost:4000/api/v1";
  assert.equal(resolveCustomerApiRequestUrl(request, isolated), isolated + request);
  for (const suffix of ["verify-code", "refresh", "logout", "request-code/other"]) {
    const path = "/customer/auth/" + suffix;
    assert.equal(resolveCustomerApiRequestUrl(path, api), api + path);
  }
});
