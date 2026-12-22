import test from "node:test";
import assert from "node:assert/strict";
import { configuredTvApkUrl } from "../lib/tv-apk-download.mjs";

const release = "https://media.mazettofood.uz/tv6.apk?v=106";
test("the three exact first-party TV release URLs use the verified version query", () => {
  for (const name of ["tv.apk", "tv5.apk", "tv6.apk"]) {
    assert.equal(configuredTvApkUrl("https://media.mazettofood.uz/" + name), release);
  }
  assert.equal(configuredTvApkUrl(release), release);
});

test("custom HTTPS and relative APK destinations keep their selected version", () => {
  for (const href of [
    "/downloads/tv.apk",
    "https://example.org/tv5.apk",
    "https://media.mazettofood.uz/custom.apk",
    "https://media.mazettofood.uz/tv5.apk?custom=1",
  ]) assert.equal(configuredTvApkUrl(href), href);
});

test("missing, non-HTTPS, credential-bearing or non-APK URLs are rejected", () => {
  for (const href of [
    undefined, "", "http://example.org/tv.apk", "javascript:alert(1)",
    "https://user:pass@example.org/tv.apk", "https://example.org/tv",
    "//example.org/tv.apk", "/evil\\tv.apk", "/tv.apk?custom=1",
  ]) assert.equal(configuredTvApkUrl(href), null);
});
