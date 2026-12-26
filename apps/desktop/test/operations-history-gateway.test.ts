import assert from "node:assert/strict";
import test from "node:test";
import { DesktopGateway } from "../src/gateway.js";
import { DesktopStore } from "../src/store.js";

for (const path of ["/operations-history/shifts/shift-1", "/shifts/shift-1/shortage"]) test(path + " is live-only and never replays or persists private history", async () => {
  const store = new DesktopStore(":memory:");
  const upstreamApiUrl = "https://api.example.test/api/v1";
  const authorization = "Bearer synthetic";
  const authScope = DesktopStore.authScope(authorization);
  const target = upstreamApiUrl + path;
  const cacheKey = DesktopStore.cacheKey(target, authScope);
  let online = true;
  const gateway = new DesktopGateway({
    host: "127.0.0.1",
    port: 0,
    store,
    upstreamApiUrl,
    fetchImpl: async (incoming) => {
      if (String(incoming).endsWith("/health")) {
        return Response.json({ success: true }, { status: online ? 200 : 503 });
      }
      assert.equal(String(incoming), target);
      return Response.json(
        online
          ? { success: true, data: { name: "Private synthetic actor" } }
          : { success: false },
        {
          status: online ? 200 : 503,
        },
      );
    },
  });
  try {
    const port = await gateway.start();
    const url = "http://127.0.0.1:" + port + "/api/v1" + path;
    const first = await fetch(url, {
      headers: { Authorization: authorization },
    });
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("cache-control"), "private, no-store");
    assert.equal(
      await first.json().then((result) => result.data?.name),
      "Private synthetic actor",
    );
    assert.equal(store.getCachedResponse(cacheKey), null);

    // Even a snapshot left by an earlier build must not be replayed.
    store.putCachedResponse({
      cacheKey,
      requestUrl: target,
      authScope,
      status: 200,
      contentType: "application/json",
      body: '{"data":{"name":"Old private record"}}',
      cachedAt: new Date().toISOString(),
    });
    online = false;
    for (let i = 0; i < 2; i += 1) {
      const failed = await fetch(url, {
        headers: { Authorization: authorization },
      });
      assert.equal(failed.status, 503);
      assert.equal(failed.headers.get("cache-control"), "private, no-store");
      assert.doesNotMatch(await failed.text(), /private record/);
    }
  } finally {
    await gateway.stop();
    store.close();
  }
});
