import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PrintOutcomeUnknownError } from "../src/print-errors.js";
import { DesktopStore } from "../src/store.js";
import { DesktopPrintWorker } from "../src/print-worker.js";

test("durable Windows spool markers suppress replay in either direction without losing a pre-spool retry", async (t) => {
  for (const winner of ["local", "server", "later-local", "ambiguous-server"] as const) {
    await t.test(winner, async () => {
      const directory = await mkdtemp(join(tmpdir(), "mazetto-replay-print-"));
      const path = join(directory, "test.sqlite");
      let store = new DesktopStore(path);
      let extraClock = 0;
      let safeFailureCount = winner === "local" ? 0 : winner === "later-local" ? 2 : 1;
      let acknowledgedAmbiguity = false;
      const ambiguousServer = winner === "ambiguous-server";
      let claimedServer = false;
      let paperCount = 0;
      let wasServerCompleted = false;
      let wasServerRetryable = false;
      const localId = "local-order-fixture";
      const serverId = "server-order-fixture";
      const logicalKey = `${localId}:RECEIPT`;
      const worker = new DesktopPrintWorker({
        apiUrl: "https://example.test",
        printerHost: null,
        agentId: "test",
        deviceId: "test",
        systemPrinters: [
          { name: "Till", displayName: "Till", roles: ["RECEIPT"] },
          { name: "Kitchen", displayName: "Kitchen", roles: ["KITCHEN"] },
        ],
        localQueue: {
          claim: (routes) => store.claimLocalPrintJob(routes, new Date(Date.now() + extraClock)),
          markPrinting: (id) => store.markLocalPrintJobPrinting(id),
          complete: (id, attemptId) => store.completeLocalPrintJob(id, attemptId),
          fail: (id, error, ambiguous, attemptId) => store.failLocalPrintJob(id, error, new Date(), ambiguous, attemptId),
          findLocalJobForDocument: (...args) => store.findLocalPrintJobForDocument(...args),
          wasPrinted: (...args) => store.wasLocalDocumentPrinted(...args),
          wasAmbiguousLocallyOn: (...args) => store.wasLocalDocumentAmbiguous(...args),
          wasTargetPrinted: (...args) => store.wasPrintTargetPrinted(...args),
          wasTargetAmbiguous: (...args) => store.wasPrintTargetAmbiguous(...args),
          markTargetPrinted: (...args) => store.recordPrintTarget(...args, "printed"),
          markTargetAmbiguous: (...args) => store.recordPrintTarget(...args, "ambiguous"),
          clearTargetAmbiguous: (...args) => store.clearAmbiguousPrintTarget(...args),
        },
        printSystem: async () => {
          if (safeFailureCount > 0) {
            safeFailureCount -= 1;
            throw new Error("pre-spool: layout unavailable");
          }
          paperCount += 1;
          if (ambiguousServer) throw new PrintOutcomeUnknownError("spool result unknown");
        },
        fetchImpl: async (input, init) => {
          const pathname = new URL(String(input)).pathname;
          if (pathname === "/printers") return Response.json([]);
          if (pathname.endsWith("/claim")) {
            const routes = JSON.parse(String(init?.body)).unassignedRoutes as string[];
            if (claimedServer || !routes.includes("RECEIPT")) return Response.json(null);
            claimedServer = true;
            return Response.json({
              id: "server-job", receiptId: "server-receipt", leaseToken: "lease",
              receipt: { orderId: serverId },
              payload: { documentType: "RECEIPT", orderNumber: "1", items: [{ name: "Meal" }] },
            });
          }
          if (pathname.endsWith("/complete")) wasServerCompleted = true;
          if (pathname.endsWith("/fail")) {
            const outcome = JSON.parse(String(init?.body)).outcome;
            assert.equal(outcome, ambiguousServer ? "AMBIGUOUS" : undefined);
            acknowledgedAmbiguity = outcome === "AMBIGUOUS";
            wasServerRetryable = !acknowledgedAmbiguity;
          }
          return Response.json({});
        },
      });
      try {
        store.enqueueLocalPrintJob({
          logicalKey, branchId: "test", documentType: "RECEIPT",
          payload: { documentType: "RECEIPT", orderId: localId, orderNumber: "1", items: [{ name: "Meal" }] },
        });
        store.saveLocalIdMapping({
          localId, serverId, aggregateType: "orders", commandId: "synced", authScope: "test",
        });
        assert.ok(store.findLocalPrintJobForDocument(serverId, "RECEIPT"));
        assert.equal(store.findLocalPrintJobForDocument(serverId, "KITCHEN"), null);
        worker.setAuthorization("Bearer test");
        await worker.tick();
        assert.equal(wasServerCompleted, winner !== "later-local" && !ambiguousServer);
        assert.equal(wasServerRetryable, winner === "later-local");
        assert.equal(acknowledgedAmbiguity, ambiguousServer);
        const localJobId = store.findLocalPrintJobForDocument(serverId, "RECEIPT")!;
        // Verify that either route's target result survives reopening SQLite.
        store.close();
        store = new DesktopStore(path);
        assert.equal(store.wasPrintTargetPrinted("local", localJobId, "Till"), winner !== "later-local" && !ambiguousServer);
        assert.equal(store.wasPrintTargetAmbiguous("local", localJobId, "Till"), ambiguousServer);
        extraClock = 6000;
        await worker.tick();
        assert.equal(paperCount, 1);
        assert.equal(store.wasLocalDocumentPrinted(serverId, "RECEIPT"), !ambiguousServer);
        if (winner === "later-local") {
          claimedServer = false;
          await worker.tick();
          assert.equal(wasServerCompleted, true);
          assert.equal(paperCount, 1);
        }
      } finally {
        await worker.stop();
        store.close();
        await rm(directory, { recursive: true, force: true });
      }
    });
  }
});

test("a process killed during native spooling leaves a durable local ambiguity marker", async () => {
  const directory = await mkdtemp(join(tmpdir(), "mazetto-print-crash-"));
  const path = join(directory, "test.sqlite");
  const source = join(directory, "simulate-native-print.mjs");
  const makeStore = () => new DesktopStore(path);
  let store = makeStore();
  let storeOpen = true;
  const localId = "local-crash-fixture";
  const serverId = "server-crash-fixture";
  const payload = { documentType: "RECEIPT", orderId: localId, orderNumber: "2", items: [{ name: "Meal" }] };
  let child: ReturnType<typeof spawn> | null = null;
  try {
    store.enqueueLocalPrintJob({
      logicalKey: `${localId}:RECEIPT`, branchId: "test", documentType: "RECEIPT", payload,
    });
    store.saveLocalIdMapping({ localId, serverId, aggregateType: "orders", commandId: "synced", authScope: "test" });
    const pendingLocal = store.claimLocalPrintJob(["RECEIPT"])!;
    const attempt = store.markLocalPrintJobPrinting(pendingLocal.id);
    assert.ok(attempt);
    store.failLocalPrintJob(pendingLocal.id, "pre-spool: layout unavailable", new Date(Date.now() + 60_000), false, attempt);
    store.close();
    storeOpen = false;
    await writeFile(source, `
      import { DesktopStore } from ${JSON.stringify(new URL("../src/store.ts", import.meta.url).href)};
      import { DesktopPrintWorker } from ${JSON.stringify(new URL("../src/print-worker.ts", import.meta.url).href)};
      const store = new DesktopStore(process.argv[2]);
      let claimed = false;
      const worker = new DesktopPrintWorker({
        apiUrl: "https://example.test", printerHost: null, agentId: "test", deviceId: "test",
        systemPrinters: [{ name: "Till", displayName: "Till", roles: ["RECEIPT"] }],
        localQueue: {
          claim: () => null, complete: () => {}, fail: () => {},
          wasPrinted: (...args) => store.wasLocalDocumentPrinted(...args),
          findLocalJobForDocument: (...args) => store.findLocalPrintJobForDocument(...args),
          markTargetAmbiguous: (...args) => store.recordPrintTarget(...args, "ambiguous"),
        },
        printSystem: async () => {
          console.log("NATIVE_PENDING");
          await new Promise(() => {});
        },
        fetchImpl: async (input) => {
          const pathname = new URL(String(input)).pathname;
          if (pathname.endsWith("/printers")) return Response.json([]);
          if (pathname.endsWith("/claim")) {
            if (claimed) return Response.json(null);
            claimed = true;
            return Response.json({ id: "remote", receiptId: "receipt", leaseToken: "lease",
              receipt: { orderId: ${JSON.stringify(serverId)} }, payload: ${JSON.stringify(payload)} });
          }
          return Response.json({});
        },
      });
      worker.setAuthorization("Bearer test");
      await worker.tick();
    `);
    child = spawn(process.execPath, ["--import", "tsx", source, path], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stderr!.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
    const exited = once(child, "exit");
    await new Promise<void>((resolve, reject) => {
      const current = child!;
      const timeout = setTimeout(() => reject(new Error("Native checkpoint not reached: " + stderr)), 5000);
      current.on("exit", (code) => { clearTimeout(timeout); reject(new Error("Simulator exited: " + code + " " + stderr)); });
      current.stdout!.on("data", (chunk: Buffer) => {
        stdout += chunk.toString();
        if (stdout.includes("NATIVE_PENDING")) { clearTimeout(timeout); resolve(); }
      });
    });
    assert.equal(child.kill("SIGKILL"), true);
    await exited;
    child = null;
    store = makeStore();
    storeOpen = true;
    assert.equal(store.wasLocalDocumentAmbiguous(serverId, "RECEIPT", "Till"), true);
    assert.equal(store.wasLocalDocumentPrinted(serverId, "RECEIPT", "Till"), false);
    let attempts = 0;
    const rebooted = new DesktopPrintWorker({
      apiUrl: "https://example.test", printerHost: null, agentId: "test", deviceId: "test",
      systemPrinters: [{ name: "Till", displayName: "Till", roles: ["RECEIPT"] }],
      localQueue: {
        claim: (routes) => store.claimLocalPrintJob(routes, new Date(Date.now() + 120_000)),
        markPrinting: (id) => store.markLocalPrintJobPrinting(id),
        complete: () => assert.fail("Ambiguous paper may not become printed"),
        fail: (id, detail, ambiguous, attemptId) => {
          attempts += 1;
          assert.equal(ambiguous, true);
          store.failLocalPrintJob(id, detail, new Date(), ambiguous, attemptId);
        },
        wasPrinted: (...args) => store.wasLocalDocumentPrinted(...args),
        wasTargetAmbiguous: (...args) => store.wasPrintTargetAmbiguous(...args),
      },
      printSystem: async () => assert.fail("Restart may not send ambiguous paper again"),
    });
    await rebooted.tick();
    await rebooted.stop();
    assert.equal(attempts, 1);
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      const terminated = once(child, "exit");
      if (child.kill()) await terminated.catch(() => undefined);
    }
    if (storeOpen) store.close();
    await rm(directory, { recursive: true, force: true });
  }
});
