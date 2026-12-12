import assert from "node:assert/strict";
import test from "node:test";
import { immutableProductImageRedirect, isPublicProductImageResponse, optimizableImmutableProduct } from "../src/product-image-cache.js";

const valid = "https://media.mazettofood.uz/tenants/acme-1/products/11111111-1111-4111-8111-111111111111.webp";
const optimizer = (source = valid) => "https://pos.mazettofood.uz/_next/image?" +
  new URLSearchParams({ url: source, w: "640", q: "75" });

test("only official Next optimizer variants of immutable product uploads qualify", () => {
  assert.equal(optimizableImmutableProduct(optimizer()), true);
  for (const src of [
    valid.replace("media.mazettofood.uz", "media.mazettofood.uz.invalid"),
    valid.replace("https://", "https://user:secret@"),
    valid.replace("/products/", "/receipts/"),
    valid.replace(".webp", ".svg"),
    valid.replace("11111111-1111-4111-8111-111111111111", "unversioned"),
    valid + "?token=secret",
    valid + "#anything",
  ]) assert.equal(optimizableImmutableProduct(optimizer(src)), false, src);
  assert.equal(optimizableImmutableProduct(optimizer().replace("pos.mazettofood.uz", "attacker.invalid")), false);
  assert.equal(optimizableImmutableProduct(optimizer() + "&w=640"), false);
  for (const width of ["192", "384"]) {
    const request = optimizer().replace("w=640&q=75", "w=" + width + "&q=52");
    assert.equal(optimizableImmutableProduct(request), true);
    assert.equal(optimizableImmutableProduct(request.replace("q=52", "q=51")), false);
    assert.ok(immutableProductImageRedirect({ url: request, method: "GET", resourceType: "image" }));
  }
  assert.equal(optimizableImmutableProduct(optimizer().replace("q=75", "q=52")), false);
});
test("only an explicitly public successful raster image response gets the longer TTL", () => {
  const responseHeaders = { "Content-Type": ["image/webp"], "Cache-Control": ["public, max-age=100, must-revalidate"], Vary: ["Accept"] };
  const request = { url: optimizer(), method: "GET", resourceType: "image", statusCode: 200, responseHeaders };
  assert.equal(isPublicProductImageResponse(request), true);
  assert.equal(responseHeaders["Cache-Control"][0], "public, max-age=100, must-revalidate");
  for (const override of [
    { method: "POST" }, { resourceType: "xhr" }, { statusCode: 404 },
    { responseHeaders: { ...responseHeaders, "Content-Type": ["text/html"] } },
    { responseHeaders: { ...responseHeaders, "Cache-Control": ["public, private"] } },
    { responseHeaders: { ...responseHeaders, "Cache-Control": ["public, no-cache"] } },
    { responseHeaders: { ...responseHeaders, "Cache-Control": ["public, no-store"] } },
    { responseHeaders: { ...responseHeaders, "Cache-Control": ["max-age=100"] } },
    { responseHeaders: { ...responseHeaders, "Set-Cookie": ["x=y"] } },
    { responseHeaders: { ...responseHeaders, Vary: ["Accept, Authorization"] } },
  ]) assert.equal(isPublicProductImageResponse({ ...request, ...override }), false);
});

test("custom scheme handoff is limited to normal image GETs for verified URLs", () => {
  const request = { url: optimizer(), method: "GET", resourceType: "image" };
  const actual = immutableProductImageRedirect(request);
  assert.ok(actual);
  const rewritten = new URL(actual);
  assert.equal(rewritten.protocol, "mazetto-catalog-image:");
  assert.equal(rewritten.searchParams.get("url"), request.url);
  assert.equal(immutableProductImageRedirect({ ...request, resourceType: "mainFrame" }), undefined);
  assert.equal(immutableProductImageRedirect({ ...request, method: "POST" }), undefined);
  assert.equal(immutableProductImageRedirect({ ...request, url: optimizer(valid + "?token=x") }), undefined);
});
