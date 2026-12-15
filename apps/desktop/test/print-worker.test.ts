import assert from "node:assert/strict";
import { createServer } from "node:net";
import test from "node:test";
import { PrintDiagnostics } from "../src/print-diagnostics.js";
import { DesktopPrintWorker } from "../src/print-worker.js";

test("ESC/POS item notes skip whitespace and preserve real customer notes", () => {
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "test",
    deviceId: "test",
  });
  const encode = (
    worker as unknown as {
      encodeCommand: (
        value: Record<string, unknown>,
        columns: number,
      ) => Buffer;
    }
  ).encodeCommand.bind(worker);
  assert.doesNotMatch(
    encode(
      { type: "item", name: "Tea", quantity: "1", notes: "  \n\t" },
      48,
    ).toString(),
    /Izoh:/,
  );
  assert.match(
    encode(
      { type: "item", name: "Tea", quantity: "1", notes: " no sugar " },
      48,
    ).toString(),
    /Izoh: no sugar/,
  );
});

test("local print attempt is persisted before sending data to the printer", async () => {
  const order: string[] = [];
  const completedAttempts: string[] = [];
  const job = {
    id: "local-print-order",
    logicalKey: "local-print-order:RECEIPT",
    branchId: "branch-1",
    documentType: "RECEIPT",
    payloadJson: validOfflinePrintPayload("local-print-order"),
    attempts: 1,
  };
  let claimed = false;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Till A", displayName: "Till A", roles: ["RECEIPT"] },
    ],
    printSystem: async () => {
      order.push("paper");
    },
    localQueue: {
      claim: () => {
        if (claimed) return null;
        claimed = true;
        return job;
      },
      markPrinting: () => {
        order.push("printing");
        return "attempt-1";
      },
      complete: (_id, attemptId) => {
        order.push("complete");
        if (attemptId) completedAttempts.push(attemptId);
      },
      fail: (_id, error) => assert.fail(error),
      wasPrinted: () => false,
    },
  });

  await worker.tick();
  assert.deepEqual(order, ["printing", "paper", "complete"]);
  assert.deepEqual(completedAttempts, ["attempt-1"]);
});

test("local queue database failures are reported, backed off, and do not escape the worker tick", async () => {
  const failures: unknown[] = [];
  let claimCalls = 0;
  let serverRequests = 0;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Till A", displayName: "Till A", roles: ["RECEIPT"] },
    ],
    printSystem: async () => undefined,
    localQueue: {
      claim: () => {
        claimCalls += 1;
        throw new Error("SQLite database is locked");
      },
      complete: () => undefined,
      fail: () => undefined,
      wasPrinted: () => false,
    },
    onError: (error) => failures.push(error),
    fetchImpl: async () => {
      serverRequests += 1;
      throw new Error("server polling should wait for local recovery");
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();
  await worker.tick();

  assert.equal(claimCalls, 1);
  assert.equal(serverRequests, 0);
  assert.equal(failures.length, 1);
  assert.match(String(failures[0]), /database is locked/);
});

test("server polling failures are reported and backed off", async () => {
  const failures: unknown[] = [];
  let requests = 0;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    onError: (error) => failures.push(error),
    fetchImpl: async () => {
      requests += 1;
      throw new Error("printer registry unavailable");
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();
  await worker.tick();

  assert.equal(requests, 1);
  assert.equal(failures.length, 1);
  assert.match(String(failures[0]), /printer registry unavailable/);
});

test("failed ambiguous-job persistence after paper output cannot crash or keep polling", async () => {
  const job = {
    id: "local-ambiguous-persistence-failed",
    logicalKey: "local-ambiguous-persistence-failed:RECEIPT",
    branchId: "branch-1",
    documentType: "RECEIPT",
    payloadJson: validOfflinePrintPayload("local-ambiguous-persistence-failed"),
    attempts: 1,
  };
  const reported: unknown[] = [];
  let claims = 0;
  let prints = 0;
  let serverRequests = 0;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Till A", displayName: "Till A", roles: ["RECEIPT"] },
    ],
    printSystem: async () => {
      prints += 1;
    },
    localQueue: {
      claim: () => (claims++ === 0 ? job : null),
      markPrinting: () => "attempt-1",
      complete: () => assert.fail("ambiguous paper must not be completed"),
      fail: () => {
        throw new Error("SQLite dead-letter write failed");
      },
      wasPrinted: () => false,
      markTargetPrinted: () => {
        throw new Error("SQLite target write failed");
      },
      markTargetAmbiguous: () => undefined,
    },
    onError: (error) => reported.push(error),
    fetchImpl: async () => {
      serverRequests += 1;
      throw new Error("server polling should wait for local recovery");
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();
  await worker.tick();

  assert.equal(prints, 1);
  assert.equal(claims, 1);
  assert.equal(serverRequests, 0);
  assert.equal(reported.length, 1);
  assert.match(String(reported[0]), /dead-letter write failed/);
});

test("a printed receipt with failed result persistence is treated as ambiguous", async () => {
  let claimed = false;
  let printCalls = 0;
  const failures: Array<{
    message: string;
    ambiguous?: boolean;
    attemptId?: string;
  }> = [];
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Till A", displayName: "Till A", roles: ["RECEIPT"] },
    ],
    printSystem: async () => {
      printCalls += 1;
    },
    localQueue: {
      claim: () => {
        if (claimed) return null;
        claimed = true;
        return {
          id: "local-print-result-write-failed",
          logicalKey: "local-print-result-write-failed:RECEIPT",
          branchId: "branch-1",
          documentType: "RECEIPT",
          payloadJson: validOfflinePrintPayload("local-print-result-write-failed"),
          attempts: 1,
        };
      },
      markPrinting: () => "attempt-1",
      complete: () => {
        throw new Error("SQLite result write failed");
      },
      fail: (_id, error, ambiguous, attemptId) => {
        failures.push({ message: error, ambiguous, attemptId });
      },
      wasPrinted: () => false,
    },
  });

  await worker.tick();
  assert.equal(printCalls, 1);
  assert.deepEqual(failures, [
    {
      message: "SQLite result write failed",
      ambiguous: true,
      attemptId: "attempt-1",
    },
  ]);
});

test("a printed target with failed persistence is not automatically printed twice", async () => {
  const job = {
    id: "local-target-write-failed",
    logicalKey: "local-target-write-failed:RECEIPT",
    branchId: "branch-1",
    documentType: "RECEIPT",
    payloadJson: validOfflinePrintPayload("local-target-write-failed"),
    attempts: 1,
  };
  const failures: Array<{ error: string; ambiguous?: boolean }> = [];
  const ambiguousTargets: string[] = [];
  let claims = 0;
  let printed = 0;
  let deadLetter = false;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Till A", displayName: "Till A", roles: ["RECEIPT"] },
    ],
    printSystem: async () => {
      printed += 1;
    },
    localQueue: {
      claim: () => {
        claims += 1;
        return deadLetter || claims > 1 ? null : job;
      },
      complete: () => assert.fail("ambiguous paper must not be completed"),
      fail: (_id, error, ambiguous) => {
        failures.push({ error, ambiguous });
        deadLetter = Boolean(ambiguous);
      },
      wasPrinted: () => false,
      markTargetPrinted: () => {
        throw new Error("SQLite target write failed");
      },
      markTargetAmbiguous: (_scope, jobId, name) =>
        ambiguousTargets.push(`${jobId}:${name}`),
    },
  });

  await worker.tick();
  await worker.tick();

  assert.equal(printed, 1);
  assert.equal(failures.length, 1);
  assert.equal(failures[0]?.ambiguous, true);
  assert.match(
    failures[0]?.error ?? "",
    /qog'ozni tekshirmasdan qayta chop etmang/i,
  );
  assert.deepEqual(ambiguousTargets, ["local-target-write-failed:Till A"]);
});

test("a local printer job is not sent if its durable attempt cannot be recorded", async () => {
  let claimed = false;
  let printCalls = 0;
  let completionCalls = 0;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Till A", displayName: "Till A", roles: ["RECEIPT"] },
    ],
    printSystem: async () => {
      printCalls += 1;
    },
    localQueue: {
      claim: () => {
        if (claimed) return null;
        claimed = true;
        return {
          id: "local-print-untracked",
          logicalKey: "local-print-untracked:RECEIPT",
          branchId: "branch-1",
          documentType: "RECEIPT",
          payloadJson: validOfflinePrintPayload("local-print-untracked"),
          attempts: 1,
        };
      },
      markPrinting: () => false,
      complete: () => {
        completionCalls += 1;
      },
      fail: () => undefined,
      wasPrinted: () => false,
    },
  });

  await worker.tick();
  assert.equal(printCalls, 0);
  assert.equal(completionCalls, 0);
});

test("offline receipt and kitchen documents print through selected Windows drivers", async () => {
  const printed: Array<{
    name: string;
    type: string;
    paperWidthMm?: number;
    paperFormat?: string;
  }> = [];
  const completed: string[] = [];
  const jobs = [
    {
      id: "local-1",
      logicalKey: "order-1:RECEIPT",
      branchId: "branch-1",
      documentType: "RECEIPT",
      payloadJson: validOfflinePrintPayload("order-1", "RECEIPT"),
      attempts: 0,
    },
    {
      id: "local-2",
      logicalKey: "order-1:KITCHEN",
      branchId: "branch-1",
      documentType: "KITCHEN",
      payloadJson: validOfflinePrintPayload("order-1", "KITCHEN"),
      attempts: 0,
    },
  ];
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      {
        name: "Windows POS",
        displayName: "Windows POS",
        roles: ["RECEIPT"],
        paperWidthMm: 58,
      },
      {
        name: "Windows Kitchen",
        displayName: "Windows Kitchen",
        roles: ["KITCHEN"],
        paperWidthMm: 210,
      },
    ],
    printSystem: async (name, receipt, paperSettings) => {
      printed.push({
        name,
        type: receipt.documentType ?? "",
        paperWidthMm: paperSettings?.paperWidthMm,
        paperFormat: paperSettings?.paperFormat,
      });
    },
    localQueue: {
      claim: (types) => {
        const index = jobs.findIndex((job) => types.includes(job.documentType));
        return index >= 0 ? jobs.splice(index, 1)[0]! : null;
      },
      complete: (id) => completed.push(id),
      fail: () => undefined,
      wasPrinted: () => false,
    },
  });

  await worker.tick();
  await worker.tick();

  assert.deepEqual(printed, [
    {
      name: "Windows POS",
      type: "RECEIPT",
      paperWidthMm: 58,
      paperFormat: "ROLL",
    },
    {
      name: "Windows Kitchen",
      type: "KITCHEN",
      paperWidthMm: 210,
      paperFormat: "A4",
    },
  ]);
  assert.deepEqual(completed, ["local-1", "local-2"]);
});

test("custom label profiles work through any installed Windows printer driver", async () => {
  let printed: {
    name: string;
    format?: string;
    width?: number;
    height?: number;
  } | null = null;
  let claimed = false;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      {
        name: "Generic USB Label Printer",
        displayName: "Generic USB Label Printer",
        roles: ["RECEIPT"],
        paperFormat: "LABEL",
        paperWidthMm: 100,
        paperHeightMm: 60,
      },
    ],
    printSystem: async (name, _receipt, paper) => {
      printed = {
        name,
        format: paper?.paperFormat,
        width: paper?.paperWidthMm,
        height: paper?.paperHeightMm,
      };
    },
    localQueue: {
      claim: () => {
        if (claimed) return null;
        claimed = true;
        return {
          id: "label-job-1",
          logicalKey: "order-label:RECEIPT",
          branchId: "branch-1",
          documentType: "RECEIPT",
          payloadJson: validOfflinePrintPayload("order-label"),
          attempts: 0,
        };
      },
      complete: () => undefined,
      fail: () => undefined,
      wasPrinted: () => false,
    },
  });

  await worker.tick();

  assert.deepEqual(printed, {
    name: "Generic USB Label Printer",
    format: "LABEL",
    width: 100,
    height: 60,
  });
});

test("print worker stop waits for the active local paper job", async () => {
  let claims = 0;
  let completed = 0;
  let beginPrint: () => void = () => undefined;
  let releasePrint: () => void = () => undefined;
  const printStarted = new Promise<void>((resolve) => {
    beginPrint = resolve;
  });
  const printGate = new Promise<void>((resolve) => {
    releasePrint = resolve;
  });
  const job = {
    id: "active-print-job",
    logicalKey: "order-active:RECEIPT",
    branchId: "branch-1",
    documentType: "RECEIPT",
    payloadJson: validOfflinePrintPayload("order-active"),
    attempts: 0,
  };
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Receipt", displayName: "Receipt", roles: ["RECEIPT"] },
    ],
    printSystem: async () => {
      beginPrint();
      await printGate;
    },
    localQueue: {
      claim: () => {
        claims += 1;
        return job;
      },
      complete: () => {
        completed += 1;
      },
      fail: (_id, error) => assert.fail(error),
      wasPrinted: () => false,
    },
  });

  const ticking = worker.tick();
  await printStarted;
  let stopped = false;
  const stopping = worker.stop().then(() => {
    stopped = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(stopped, false);

  releasePrint();
  await Promise.all([ticking, stopping]);
  await worker.tick();

  assert.equal(claims, 1);
  assert.equal(completed, 1);
});

test("failed local print is not retried again before its backoff is due", async () => {
  let claims = 0;
  let failures = 0;
  let claimed = false;
  const job = {
    id: "retrying-print-job",
    logicalKey: "order-retry:RECEIPT",
    branchId: "branch-1",
    documentType: "RECEIPT",
    payloadJson: validOfflinePrintPayload("order-retry"),
    attempts: 0,
  };
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Receipt", displayName: "Receipt", roles: ["RECEIPT"] },
    ],
    printSystem: async () => {
      throw new Error("Printer is offline");
    },
    localQueue: {
      claim: () => {
        claims += 1;
        if (claimed) return null;
        claimed = true;
        return job;
      },
      complete: () => assert.fail("failed print must not complete"),
      fail: () => {
        failures += 1;
      },
      wasPrinted: () => false,
    },
  });

  await worker.tick();

  assert.equal(claims, 2);
  assert.equal(failures, 1);
});

test("offline print queue routes documents across multiple configured system printers", async () => {
  const printed: string[] = [];
  const jobs = [
    {
      id: "receipt-job",
      logicalKey: "order-2:RECEIPT",
      branchId: "branch-1",
      documentType: "RECEIPT",
      payloadJson: validOfflinePrintPayload("order-2"),
      attempts: 0,
    },
    {
      id: "kitchen-job",
      logicalKey: "order-2:KITCHEN",
      branchId: "branch-1",
      documentType: "KITCHEN",
      payloadJson: validOfflinePrintPayload("order-2"),
      attempts: 0,
    },
  ];
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      {
        name: "Till A",
        displayName: "Till A",
        roles: ["RECEIPT"],
        paperWidthMm: 58,
      },
      {
        name: "Till B",
        displayName: "Till B",
        roles: ["RECEIPT"],
        paperWidthMm: 80,
      },
      {
        name: "Kitchen 1",
        displayName: "Kitchen 1",
        roles: ["KITCHEN"],
        paperWidthMm: 210,
      },
    ],
    printSystem: async (name, receipt) => {
      printed.push(name + ":" + receipt.documentType);
    },
    localQueue: {
      claim: (types) => {
        const index = jobs.findIndex((job) => types.includes(job.documentType));
        return index < 0 ? null : jobs.splice(index, 1)[0]!;
      },
      complete: () => undefined,
      fail: (_id, error) => assert.fail(error),
      wasPrinted: () => false,
    },
  });

  await worker.tick();

  assert.deepEqual(
    printed.sort(),
    ["Till A:RECEIPT", "Till B:RECEIPT", "Kitchen 1:KITCHEN"].sort(),
  );
});

test("a failed printer target does not block other targets or duplicate successful copies on retry", async () => {
  const targetNames = Array.from(
    { length: 7 },
    (_, index) => "Till " + (index + 1),
  );
  const job = {
    id: "fanout-retry-job",
    logicalKey: "order-fanout-retry:RECEIPT",
    branchId: "branch-1",
    documentType: "RECEIPT",
    payloadJson: validOfflinePrintPayload("order-fanout-retry"),
    attempts: 1,
  };
  const printedTargets = new Set<string>();
  const printCounts = new Map<string, number>();
  const completed: string[] = [];
  const failures: Array<{ id: string; error: string; ambiguous?: boolean }> =
    [];
  let initialClaimed = false;
  let retryRequested = false;
  let retryClaimed = false;
  let active = 0;
  let maximumActive = 0;
  let firstAttemptFailed = false;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: targetNames.map((name) => ({
      name,
      displayName: name,
      roles: ["RECEIPT"],
    })),
    printSystem: async (name) => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      printCounts.set(name, (printCounts.get(name) ?? 0) + 1);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      if (name === "Till 1" && !firstAttemptFailed) {
        firstAttemptFailed = true;
        throw new Error("Printer offline");
      }
    },
    localQueue: {
      claim: () => {
        if (!initialClaimed) {
          initialClaimed = true;
          return job;
        }
        if (retryRequested && !retryClaimed) {
          retryClaimed = true;
          return job;
        }
        return null;
      },
      complete: (id) => completed.push(id),
      fail: (id, error, ambiguous) => failures.push({ id, error, ambiguous }),
      wasPrinted: () => false,
      wasTargetPrinted: (_scope, jobId, name) =>
        printedTargets.has(jobId + ":" + name),
      markTargetPrinted: (_scope, jobId, name) =>
        printedTargets.add(jobId + ":" + name),
    },
  });

  await worker.tick();

  assert.equal(maximumActive, 4);
  assert.deepEqual(
    [...printedTargets].sort(),
    targetNames
      .slice(1)
      .map((name) => "fanout-retry-job:" + name)
      .sort(),
  );
  assert.equal(failures.length, 1);
  assert.match(failures[0]?.error ?? "", /Till 1: Printer offline/);
  assert.deepEqual(completed, []);

  retryRequested = true;
  await worker.tick();

  assert.deepEqual(completed, ["fanout-retry-job"]);
  assert.deepEqual(failures, [
    {
      id: "fanout-retry-job",
      error: "Till 1: Printer offline",
      ambiguous: false,
    },
  ]);
  assert.equal(printCounts.get("Till 1"), 2);
  for (const name of targetNames.slice(1))
    assert.equal(printCounts.get(name), 1);
});

test("server print worker keeps unassigned printer writes sequential and drains at most five jobs per tick", async () => {
  const jobs = Array.from({ length: 7 }, (_, index) => ({
    id: `job-${index + 1}`,
    receiptId: `receipt-${index + 1}`,
    leaseToken: `lease-${index + 1}`,
    payload: {
      documentType: "RECEIPT",
      orderNumber: String(index + 1),
      items: [{ name: "Lavash", quantity: 1 }],
    },
    receipt: { orderId: `order-${index + 1}`, documentType: "RECEIPT" },
    printer: null,
  }));
  let nextJob = 0;
  let claims = 0;
  let activePrints = 0;
  let maxActivePrints = 0;
  const printed: string[] = [];
  const completed: string[] = [];
  const diagnostics = new PrintDiagnostics();
  const worker = new DesktopPrintWorker({
    diagnostics,
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Receipt", displayName: "Receipt", roles: ["RECEIPT"] },
    ],
    printSystem: async (_name, receipt) => {
      activePrints += 1;
      maxActivePrints = Math.max(maxActivePrints, activePrints);
      await new Promise((resolve) => setTimeout(resolve, 0));
      printed.push(receipt.orderId ?? "");
      activePrints -= 1;
    },
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith("/dispatching")) return jsonResponse({});
      if (url.endsWith("/printers")) return jsonResponse([]);
      if (url.endsWith("/print-jobs/claim")) {
        claims += 1;
        return jsonResponse(jobs[nextJob++] ?? null);
      }
      const completedMatch = url.match(/\/print-jobs\/([^/]+)\/complete$/);
      if (completedMatch) {
        completed.push(decodeURIComponent(completedMatch[1]!));
        return jsonResponse({});
      }
      throw new Error(`Unexpected request: ${url}`);
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();
  assert.equal(claims, 5);
  assert.equal(completed.length, 5);
  assert.deepEqual(printed, [
    "order-1",
    "order-2",
    "order-3",
    "order-4",
    "order-5",
  ]);
  assert.equal(maxActivePrints, 1);

  await worker.tick();
  assert.equal(claims, 8);
  assert.equal(completed.length, 7);
  assert.equal(maxActivePrints, 1);
  const recorded = diagnostics.snapshot();
  assert.equal(recorded.claimRequest?.samples, 8);
  assert.equal(recorded.dispatchMarkerRequest?.samples, 7);
  assert.equal(recorded.completeRequest?.samples, 7);
});

test("server print worker drains assigned printers concurrently but preserves each printer queue order", async () => {
  const queues = new Map([
    ["printer-1", [1, 2, 3]],
    ["printer-2", [1, 2, 3]],
  ]);
  const activeByPrinter = new Map<string, number>();
  const printedByPrinter = new Map<string, number[]>();
  let activePrints = 0;
  let maxActivePrints = 0;
  const completed: string[] = [];
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Till 1", displayName: "Till 1", roles: ["RECEIPT"] },
      { name: "Till 2", displayName: "Till 2", roles: ["RECEIPT"] },
    ],
    printSystem: async (name, receipt) => {
      const orderNumber = Number(receipt.content?.orderNumber);
      activePrints += 1;
      maxActivePrints = Math.max(maxActivePrints, activePrints);
      activeByPrinter.set(name, (activeByPrinter.get(name) ?? 0) + 1);
      const orders = printedByPrinter.get(name) ?? [];
      orders.push(orderNumber);
      printedByPrinter.set(name, orders);
      await new Promise((resolve) => setTimeout(resolve, 5));
      assert.equal(activeByPrinter.get(name), 1, name + " queue overlapped");
      activeByPrinter.set(name, activeByPrinter.get(name)! - 1);
      activePrints -= 1;
    },
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/dispatching")) return jsonResponse({});
      if (url.endsWith("/printers")) {
        return jsonResponse([
          {
            id: "printer-1",
            name: "Till 1",
            isActive: true,
            status: "ONLINE",
            metadata: { printRoles: ["RECEIPT"] },
          },
          {
            id: "printer-2",
            name: "Till 2",
            isActive: true,
            status: "ONLINE",
            metadata: { printRoles: ["RECEIPT"] },
          },
        ]);
      }
      if (url.endsWith("/print-jobs/claim")) {
        const body = JSON.parse(String(init?.body)) as {
          printerIds: string[];
          acceptUnassigned: boolean;
        };
        assert.equal(body.acceptUnassigned, false);
        assert.equal(body.printerIds.length, 1);
        const printerId = body.printerIds[0]!;
        const orderNumber = queues.get(printerId)?.shift();
        if (orderNumber === undefined) return jsonResponse(null);
        const printerNumber = printerId === "printer-1" ? 1 : 2;
        return jsonResponse({
          id: printerId + "-job-" + orderNumber,
          receiptId: printerId + "-receipt-" + orderNumber,
          leaseToken: "lease-" + printerId + "-" + orderNumber,
          payload: {
            documentType: "RECEIPT",
            orderNumber: String(orderNumber),
            items: [{ name: "Lavash", quantity: 1 }],
          },
          receipt: {
            orderId: printerId + "-order-" + orderNumber,
            documentType: "RECEIPT",
          },
          printer: {
            id: printerId,
            name: "Till " + printerNumber,
            metadata: {},
          },
        });
      }
      const completedMatch = url.match(/\/print-jobs\/([^/]+)\/complete$/);
      if (completedMatch) {
        completed.push(decodeURIComponent(completedMatch[1]!));
        return jsonResponse({});
      }
      throw new Error("Unexpected request: " + url);
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();

  assert.equal(completed.length, 5);
  assert.equal(maxActivePrints, 2);
  for (const printerName of ["Till 1", "Till 2"]) {
    const orders = printedByPrinter.get(printerName) ?? [];
    assert.deepEqual(orders, [1, 2, 3].slice(0, orders.length));
  }
  assert.equal(activeByPrinter.get("Till 1"), 0);
  assert.equal(activeByPrinter.get("Till 2"), 0);

  await worker.tick();

  assert.equal(completed.length, 6);
  assert.equal(maxActivePrints, 2);
  assert.deepEqual(printedByPrinter.get("Till 1"), [1, 2, 3]);
  assert.deepEqual(printedByPrinter.get("Till 2"), [1, 2, 3]);
});

test("duplicate printer records for one Windows queue stay sequential", async () => {
  const queueJobs = [
    { printerId: "printer-1", orderNumber: 1 },
    { printerId: "printer-1-alias", orderNumber: 2 },
    { printerId: "printer-1", orderNumber: 3 },
    { printerId: "printer-1-alias", orderNumber: 4 },
  ];
  const printed: number[] = [];
  const completed: string[] = [];
  let active = 0;
  let maxActive = 0;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Till 1", displayName: "Till 1", roles: ["RECEIPT"] },
    ],
    printSystem: async (_name, receipt) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      printed.push(Number(receipt.content?.orderNumber));
      await new Promise((resolve) => setTimeout(resolve, 2));
      active -= 1;
    },
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/dispatching")) return jsonResponse({});
      if (url.endsWith("/printers")) {
        return jsonResponse([
          {
            id: "printer-1",
            name: "Till 1",
            isActive: true,
            status: "ONLINE",
            metadata: { printRoles: ["RECEIPT"] },
          },
          {
            id: "printer-1-alias",
            name: "Till 1",
            isActive: true,
            status: "ONLINE",
            metadata: { printRoles: ["RECEIPT"] },
          },
        ]);
      }
      if (url.endsWith("/print-jobs/claim")) {
        const body = JSON.parse(String(init?.body)) as {
          printerIds: string[];
          acceptUnassigned: boolean;
        };
        assert.deepEqual(body.printerIds, ["printer-1", "printer-1-alias"]);
        assert.equal(body.acceptUnassigned, false);
        const index = queueJobs.findIndex((job) =>
          body.printerIds.includes(job.printerId),
        );
        if (index < 0) return jsonResponse(null);
        const { printerId, orderNumber } = queueJobs.splice(index, 1)[0]!;
        return jsonResponse({
          id: printerId + "-job-" + orderNumber,
          receiptId: printerId + "-receipt-" + orderNumber,
          leaseToken: "lease-" + printerId + "-" + orderNumber,
          payload: {
            documentType: "RECEIPT",
            orderNumber: String(orderNumber),
            items: [{ name: "Lavash", quantity: 1 }],
          },
          receipt: {
            orderId: printerId + "-order-" + orderNumber,
            documentType: "RECEIPT",
          },
          printer: { id: printerId, name: "Till 1", metadata: {} },
        });
      }
      const completedMatch = url.match(/\/print-jobs\/([^/]+)\/complete$/);
      if (completedMatch) {
        completed.push(decodeURIComponent(completedMatch[1]!));
        return jsonResponse({});
      }
      throw new Error("Unexpected request: " + url);
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();

  assert.equal(completed.length, 4);
  assert.deepEqual(printed, [1, 2, 3, 4]);
  assert.equal(maxActive, 1);
});

test("offline local print jobs keep draining while a timed-out server poll backs off", async () => {
  const localJobs = ["q1", "q2"];
  const printed: string[] = [];
  let serverRequests = 0;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    requestTimeoutMs: 10,
    systemPrinters: [
      { name: "Receipt", displayName: "Receipt", roles: ["RECEIPT"] },
    ],
    printSystem: async (_name, receipt) => {
      printed.push(receipt.receiptNumber ?? "");
    },
    localQueue: {
      claim: () => {
        const id = localJobs.shift();
        return id
          ? {
              id,
              logicalKey: `${id}:RECEIPT`,
              branchId: "branch-1",
              documentType: "RECEIPT",
              payloadJson: validOfflinePrintPayload(id),
              attempts: 0,
            }
          : null;
      },
      complete: () => undefined,
      fail: (_id, error) => assert.fail(error),
      wasPrinted: () => false,
    },
    fetchImpl: async (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        serverRequests += 1;
        const signal = init?.signal;
        if (!signal) return reject(new Error("request timeout signal missing"));
        if (signal.aborted) return reject(signal.reason);
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      }),
  });
  worker.setAuthorization("Bearer test-token");

  const timeoutKeepAlive = setTimeout(() => undefined, 50);
  await worker.tick();
  clearTimeout(timeoutKeepAlive);
  assert.deepEqual(printed, ["OFFLINE-Q1", "OFFLINE-Q2"]);
  assert.equal(serverRequests, 1);

  localJobs.push("q3");
  await worker.tick();
  assert.deepEqual(printed, ["OFFLINE-Q1", "OFFLINE-Q2", "OFFLINE-Q3"]);
  assert.equal(serverRequests, 1);
});

test("assigned server printer jobs print only to the matching Windows queue", async () => {
  let claimed = false;
  let completed = 0;
  const printed: string[] = [];
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "queue-1", displayName: "Kassa 1", roles: ["RECEIPT"] },
      { name: "queue-2", displayName: "Kassa 2", roles: ["RECEIPT"] },
    ],
    printSystem: async (name) => {
      printed.push(name);
    },
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith("/dispatching")) return jsonResponse({});
      if (url.endsWith("/printers"))
        return jsonResponse([
          {
            id: "printer-1",
            name: "Kassa 1",
            isActive: true,
            status: "ONLINE",
            metadata: { printRoles: ["RECEIPT"] },
          },
        ]);
      if (url.endsWith("/print-jobs/claim")) {
        if (claimed) return jsonResponse(null);
        claimed = true;
        return jsonResponse({
          id: "job-1",
          receiptId: "receipt-1",
          leaseToken: "lease-1",
          receipt: {
            receiptNumber: "RCPT-1",
            documentType: "RECEIPT",
            orderId: "order-1",
          },
          payload: {
            documentType: "RECEIPT",
            orderNumber: "42",
            items: [{ name: "Lavash" }],
          },
          printer: { id: "printer-1", name: "Kassa 1", metadata: {} },
        });
      }
      if (url.endsWith("/complete")) {
        completed += 1;
        return jsonResponse({});
      }
      throw new Error("Unexpected request: " + url);
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();

  assert.deepEqual(printed, ["queue-1"]);
  assert.equal(completed, 1);
});

test("ambiguous Windows printer mapping fails instead of printing duplicate copies", async () => {
  let claimed = false;
  let printed = 0;
  let failure = "";
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "queue-1", displayName: "Kassa 1", roles: ["RECEIPT"] },
      { name: "queue-2", displayName: "Kassa 2", roles: ["RECEIPT"] },
    ],
    printSystem: async () => {
      printed += 1;
    },
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/dispatching")) return jsonResponse({});
      if (url.endsWith("/printers"))
        return jsonResponse([
          {
            id: "printer-1",
            name: "Kassa server",
            isActive: true,
            status: "ONLINE",
            metadata: { printRoles: ["RECEIPT"] },
          },
        ]);
      if (url.endsWith("/print-jobs/claim")) {
        if (claimed) return jsonResponse(null);
        claimed = true;
        return jsonResponse({
          id: "job-1",
          receiptId: "receipt-1",
          leaseToken: "lease-1",
          receipt: {
            receiptNumber: "RCPT-1",
            documentType: "RECEIPT",
            orderId: "order-1",
          },
          payload: {
            documentType: "RECEIPT",
            orderNumber: "42",
            items: [{ name: "Lavash" }],
          },
          printer: { id: "printer-1", name: "Kassa server", metadata: {} },
        });
      }
      if (url.endsWith("/fail")) {
        failure = (JSON.parse(String(init?.body)) as { error: string }).error;
        return jsonResponse({});
      }
      throw new Error("Unexpected request: " + url);
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();

  assert.equal(printed, 0);
  assert.match(failure, /Windows queue topilmadi/);
});

test("server-assigned Windows job never falls through to the generic TCP printer", async () => {
  let claimed = false;
  let socketWrites = 0;
  let failure = "";
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: "10.0.0.5",
    agentId: "desktop-device-1",
    deviceId: "device-1",
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/dispatching")) return jsonResponse({});
      if (url.endsWith("/printers"))
        return jsonResponse([
          {
            id: "printer-1",
            name: "Kassa",
            isActive: true,
            status: "ONLINE",
            metadata: { printRoles: ["RECEIPT"] },
          },
        ]);
      if (url.endsWith("/print-jobs/claim")) {
        if (claimed) return jsonResponse(null);
        claimed = true;
        return jsonResponse({
          id: "job-1",
          receiptId: "receipt-1",
          leaseToken: "lease-1",
          receipt: {
            receiptNumber: "RCPT-1",
            documentType: "RECEIPT",
            orderId: "order-1",
          },
          payload: {
            documentType: "RECEIPT",
            orderNumber: "42",
            items: [{ name: "Lavash" }],
          },
          printer: { id: "printer-1", name: "Kassa", metadata: {} },
        });
      }
      if (url.endsWith("/fail")) {
        failure = (JSON.parse(String(init?.body)) as { error: string }).error;
        return jsonResponse({});
      }
      throw new Error("Unexpected request: " + url);
    },
    socketImpl: async () => {
      socketWrites += 1;
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();

  assert.equal(socketWrites, 0);
  assert.match(failure, /Windows queue topilmadi/);
});
test("server replay is completed without duplicate paper when local document already printed", async () => {
  let completed = 0;
  let physicalPrints = 0;
  let claimed = false;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Windows POS", displayName: "Windows POS", roles: ["RECEIPT"] },
    ],
    printSystem: async () => {
      physicalPrints += 1;
    },
    localQueue: {
      claim: () => null,
      complete: () => undefined,
      fail: () => undefined,
      wasPrinted: (orderId, type) =>
        orderId === "server-order-1" && type === "RECEIPT",
    },
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith("/dispatching")) return jsonResponse({});
      if (url.endsWith("/printers")) return jsonResponse([]);
      if (url.endsWith("/print-jobs/claim")) {
        if (claimed) return jsonResponse(null);
        claimed = true;
        return jsonResponse({
          id: "job-1",
          receiptId: "receipt-1",
          leaseToken: "lease-1",
          printer: null,
        });
      }
      if (url.endsWith("/receipts/receipt-1"))
        return jsonResponse({
          orderId: "server-order-1",
          documentType: "RECEIPT",
          content: { documentType: "RECEIPT" },
        });
      if (url.endsWith("/complete")) {
        completed += 1;
        return jsonResponse({});
      }
      throw new Error(`Unexpected request: ${url}`);
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();

  assert.equal(physicalPrints, 0);
  assert.equal(completed, 1);
});

test("server replay does not repeat a locally ambiguous paper print", async () => {
  let claimed = false;
  let completed = 0;
  let dispatching = 0;
  let printed = 0;
  let failure: { outcome?: string } | undefined;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Windows POS", displayName: "Windows POS", roles: ["RECEIPT"] },
    ],
    printSystem: async () => {
      printed += 1;
    },
    localQueue: {
      claim: () => null,
      complete: () => undefined,
      fail: () => undefined,
      wasPrinted: () => false,
      wasAmbiguousLocallyOn: (orderId, type, printerName) =>
        orderId === "server-order-ambiguous" &&
        type === "RECEIPT" &&
        printerName === "Windows POS",
    },
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/printers")) return jsonResponse([]);
      if (url.endsWith("/print-jobs/claim")) {
        if (claimed) return jsonResponse(null);
        claimed = true;
        return jsonResponse({
          id: "job-ambiguous-replay",
          receiptId: "receipt-ambiguous-replay",
          leaseToken: "lease-ambiguous-replay",
          receipt: {
            orderId: "server-order-ambiguous",
            documentType: "RECEIPT",
          },
          payload: {
            documentType: "RECEIPT",
            orderNumber: "A-1",
            items: [{ name: "Lavash", quantity: "1", total: "36000" }],
          },
          printer: null,
        });
      }
      if (url.endsWith("/dispatching")) {
        dispatching += 1;
        return jsonResponse({});
      }
      if (url.endsWith("/complete")) {
        completed += 1;
        return jsonResponse({});
      }
      if (url.endsWith("/fail")) {
        failure = JSON.parse(String(init?.body)) as { outcome?: string };
        return jsonResponse({});
      }
      throw new Error("Unexpected URL: " + url);
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();

  assert.equal(printed, 0);
  assert.equal(dispatching, 1);
  assert.equal(completed, 0);
  assert.equal(failure?.outcome, "AMBIGUOUS");
});
test("offline replay skips only the server printer target already printed locally", async () => {
  let completed = 0;
  let claimed = false;
  const printedTargets: string[] = [];
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "POS Receipt", displayName: "POS Receipt", roles: ["RECEIPT"] },
      {
        name: "Kitchen Receipt",
        displayName: "Kitchen Receipt",
        roles: ["RECEIPT"],
      },
    ],
    printSystem: async (name) => {
      printedTargets.push(name);
    },
    localQueue: {
      claim: () => null,
      complete: () => undefined,
      fail: () => undefined,
      wasPrinted: (_orderId, _type, printerName) =>
        printerName === "POS Receipt",
    },
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith("/printers")) return jsonResponse([]);
      if (url.endsWith("/print-jobs/claim")) {
        if (claimed) return jsonResponse(null);
        claimed = true;
        return jsonResponse({
          id: "job-multi-printer",
          receiptId: "receipt-multi-printer",
          leaseToken: "lease-multi-printer",
          receipt: { orderId: "server-order-multi-printer" },
          payload: {
            documentType: "RECEIPT",
            orderNumber: "M-2",
            items: [{ name: "Lavash", quantity: "1", total: "36000" }],
          },
          printer: null,
        });
      }
      if (url.endsWith("/dispatching")) return jsonResponse({});
      if (url.endsWith("/complete")) {
        completed += 1;
        return jsonResponse({});
      }
      throw new Error("Unexpected URL: " + url);
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();

  assert.deepEqual(printedTargets, ["Kitchen Receipt"]);
  assert.equal(completed, 1);
});

test("manual server reprint reaches the printer even when the original was printed locally", async () => {
  let completed = 0;
  let physicalPrints = 0;
  let claimed = false;
  let printedContent: Record<string, unknown> | undefined;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Windows POS", displayName: "Windows POS", roles: ["RECEIPT"] },
    ],
    printSystem: async (_deviceName, receipt) => {
      physicalPrints += 1;
      printedContent = receipt.content ?? undefined;
    },
    localQueue: {
      claim: () => null,
      complete: () => undefined,
      fail: () => undefined,
      wasPrinted: () => true,
    },
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith("/dispatching")) return jsonResponse({});
      if (url.endsWith("/printers")) return jsonResponse([]);
      if (url.endsWith("/print-jobs/claim")) {
        if (claimed) return jsonResponse(null);
        claimed = true;
        return jsonResponse({
          id: "job-reprint-1",
          receiptId: "receipt-1",
          leaseToken: "lease-1",
          payload: {
            documentType: "RECEIPT",
            orderNumber: "M-1",
            items: [{ name: "Lavash", quantity: "1", total: "36000" }],
            __bestteamAllowLocalReprint: true,
          },
          receipt: { orderId: "server-order-1" },
          printer: null,
        });
      }
      if (url.endsWith("/complete")) {
        completed += 1;
        return jsonResponse({});
      }
      throw new Error(`Unexpected request: ${url}`);
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();

  assert.equal(physicalPrints, 1);
  assert.equal(completed, 1);
  assert.deepEqual(printedContent, {
    documentType: "RECEIPT",
    orderNumber: "M-1",
    items: [{ name: "Lavash", quantity: "1", total: "36000" }],
  });
});

test("print worker does not claim a job when no printer is ready", async () => {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const worker = createWorker(async (input, init) => {
    requests.push({ url: String(input), init });
    return jsonResponse([]);
  });

  worker.setAuthorization("Bearer test-token");
  await worker.tick();

  assert.equal(requests.length, 1);
  assert.match(requests[0]!.url, /\/printers$/);
  assert.equal(
    new Headers(requests[0]!.init?.headers).get("x-mazetto-device-id"),
    "device-1",
  );
  assert.equal(
    new Headers(requests[0]!.init?.headers).get("x-mazetto-device-token"),
    "device-secret",
  );
});

test("print worker claims only jobs for ready managed printers", async () => {
  const requestBodies: unknown[] = [];
  const worker = createWorker(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/dispatching")) return jsonResponse({});
    if (url.endsWith("/printers")) {
      return jsonResponse([
        {
          id: "printer-ready",
          isActive: true,
          status: "ONLINE",
          metadata: { host: "10.0.0.5", port: 9100 },
        },
        {
          id: "printer-offline",
          isActive: true,
          status: "OFFLINE",
          metadata: { host: "10.0.0.6", port: 9100 },
        },
        {
          id: "printer-no-host",
          isActive: true,
          status: "ONLINE",
          metadata: {},
        },
      ]);
    }
    requestBodies.push(JSON.parse(String(init?.body)));
    return jsonResponse(null);
  });

  worker.setAuthorization("Bearer test-token");
  await worker.tick();

  assert.deepEqual(requestBodies, [
    {
      agentId: "desktop-device-1",
      printerIds: ["printer-ready"],
      acceptUnassigned: false,
      unassignedRoutes: [],
    },
  ]);
  assert.equal(worker.status().managedPrinters, 1);
  assert.deepEqual(worker.status().managedPrinterDetails, [
    {
      id: "printer-ready",
      name: "Printer",
      host: "10.0.0.5",
      port: 9100,
    },
  ]);
});

test("a kitchen-only workstation claims only unassigned kitchen documents", async () => {
  const claims: Record<string, unknown>[] = [];
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: "10.0.0.5",
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Kitchen", displayName: "Kitchen", roles: ["KITCHEN"] },
    ],
    printSystem: async () => undefined,
    fetchImpl: async (input, init) => {
      if (String(input).endsWith("/printers")) return jsonResponse([]);
      claims.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return jsonResponse(null);
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();

  assert.deepEqual(claims, [
    {
      agentId: "desktop-device-1",
      printerIds: [],
      acceptUnassigned: true,
      unassignedRoutes: ["KITCHEN"],
    },
  ]);
});

test("a single mismatched Windows queue cannot claim an assigned printer job", async () => {
  const claims: Record<string, unknown>[] = [];
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Wrong queue", displayName: "Wrong queue", roles: ["KITCHEN"] },
    ],
    printSystem: async () => assert.fail("wrong queue must not print"),
    fetchImpl: async (input, init) => {
      if (String(input).endsWith("/printers"))
        return jsonResponse([
          {
            id: "server-kitchen",
            name: "Kitchen",
            isActive: true,
            status: "ONLINE",
            metadata: { printRoles: ["KITCHEN"] },
          },
        ]);
      claims.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return jsonResponse(null);
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();

  assert.deepEqual(claims[0]?.printerIds, []);
});

test("all managed printer connections are tested independently", async () => {
  const connected: string[] = [];
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    deviceToken: "device-secret",
    fetchImpl: async () =>
      jsonResponse([
        {
          id: "receipt",
          name: "Kassa",
          status: "ONLINE",
          metadata: { host: "10.0.0.5", port: 9100 },
        },
        {
          id: "kitchen",
          name: "Oshxona",
          status: "ONLINE",
          metadata: { host: "10.0.0.6", port: 9101 },
        },
      ]),
    socketImpl: async (host, port) => {
      connected.push(`${host}:${port}`);
      if (port === 9101) throw new Error("connection refused");
    },
  });
  worker.setAuthorization("Bearer test-token");

  const results = await worker.testManagedConnections();

  assert.deepEqual(connected, ["10.0.0.5:9100", "10.0.0.6:9101"]);
  assert.deepEqual(
    results.map(({ name, ok }) => ({ name, ok })),
    [
      { name: "Kassa", ok: true },
      { name: "Oshxona", ok: false },
    ],
  );
});

test("A4 paper cannot fall through to the default TCP printer", async () => {
  let claimed = false;
  let failure = "";
  let socketWrites = 0;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: "10.0.0.5",
    agentId: "desktop-device-1",
    deviceId: "device-1",
    deviceToken: "device-secret",
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/dispatching")) return jsonResponse({});
      if (url.endsWith("/printers")) {
        return jsonResponse([
          {
            id: "printer-1",
            name: "A4",
            status: "ONLINE",
            metadata: { paperWidthMm: 210 },
          },
        ]);
      }
      if (url.endsWith("/print-jobs/claim")) {
        if (claimed) return jsonResponse(null);
        claimed = true;
        return jsonResponse({
          id: "job-a4",
          receiptId: "receipt-a4",
          leaseToken: "lease-a4",
          receipt: {
            receiptNumber: "RCPT-A4",
            documentType: "RECEIPT",
            orderId: "order-1",
          },
          payload: {
            documentType: "RECEIPT",
            orderNumber: "42",
            items: [{ name: "Lavash" }],
          },
          printer: {
            id: "printer-1",
            name: "A4",
            metadata: { paperWidthMm: 210 },
          },
        });
      }
      if (url.endsWith("/fail")) {
        failure = (JSON.parse(String(init?.body)) as { error: string }).error;
        return jsonResponse({ id: "job-a4", status: "FAILED" });
      }
      throw new Error("Unexpected request: " + url);
    },
    socketImpl: async () => {
      socketWrites += 1;
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();

  assert.equal(socketWrites, 0);
  assert.match(failure, /A4 format/);
});
test("virtual ESC/POS printer receives bold, double-height hall label in a cancellation job once", async () => {
  const chunks: Buffer[] = [];
  const server = createServer((socket) => {
    socket.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  let claimed = false;
  let receiptRequests = 0;
  let completed = 0;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    deviceToken: "device-secret",
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith("/dispatching")) return jsonResponse({});
      if (url.endsWith("/printers")) {
        return jsonResponse([
          {
            id: "printer-1",
            name: "Kassa",
            status: "ONLINE",
            metadata: {
              host: "127.0.0.1",
              port: address.port,
              paperWidthMm: 58,
            },
          },
        ]);
      }
      if (url.endsWith("/print-jobs/claim")) {
        if (claimed) return jsonResponse(null);
        claimed = true;
        return jsonResponse({
          id: "job-1",
          receiptId: "receipt-1",
          leaseToken: "lease-1",
          receipt: {
            receiptNumber: "CANCEL-1",
            documentType: "CANCELLATION",
            orderId: "order-1",
          },
          payload: {
            documentType: "CANCELLATION",
            orderNumber: "42",
            items: [
              {
                name: "Achchiq katta lavash qo'shimcha pishloq",
                quantity: "1",
                total: "39000",
              },
            ],
          },
          printer: {
            id: "printer-1",
            name: "Kassa",
            metadata: {
              host: "127.0.0.1",
              port: address.port,
              paperWidthMm: 58,
            },
          },
        });
      }
      if (url.endsWith("/receipts/receipt-1")) {
        receiptRequests += 1;
        return jsonResponse({
          receiptNumber: "CANCEL-1",
          escpos: {
            commands: [
              { type: "align", value: "center" },
              { type: "bold", value: true },
              { type: "text", value: "BUYURTMA BEKOR QILINDI" },
              { type: "bold", value: false },
              { type: "text", value: "Zalda", emphasis: "takeaway" },
              {
                type: "item",
                quantity: "1",
                name: "Achchiq katta lavash qo'shimcha pishloq",
                notes: "z".repeat(35),
                total: "39000",
              },
              { type: "line" },
              { type: "cut" },
            ],
          },
        });
      }
      if (url.endsWith("/complete")) {
        completed += 1;
        return jsonResponse({ id: "job-1", status: "SUBMITTED" });
      }
      throw new Error(`Unexpected request: ${url}`);
    },
  });
  worker.setAuthorization("Bearer test-token");

  try {
    await worker.tick();
    await worker.tick();
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }

  const payload = Buffer.concat(chunks);
  assert.equal(completed, 1);
  assert.equal(receiptRequests, 1);
  assert.deepEqual([...payload.subarray(0, 2)], [0x1b, 0x40]);
  assert.match(payload.toString("utf8"), /BUYURTMA BEKOR QILINDI/);
  assert.ok(payload.includes(Buffer.from("\x1bE\x01\x1d!\x01Zalda\n\x1d!\x00\x1bE\x00", "utf8")));
  assert.ok(payload.includes(Buffer.from("1X\x1bE\x00 --- Achchiq katta lavash\nqo'shimcha pishloq", "utf8")));
  assert.ok(
    payload.includes(
      Buffer.from(
        "  " + "z".repeat(30) + "\n  " + "z".repeat(5) + "\n",
        "utf8",
      ),
    ),
  );
  assert.ok(payload.includes(Buffer.from("-".repeat(32) + "\n", "utf8")));
  assert.ok(!payload.includes(Buffer.from("-".repeat(48) + "\n", "utf8")));
  assert.deepEqual([...payload.subarray(-3)], [0x1d, 0x56, 0x00]);
});

test("lost completion and failure acknowledgements do not duplicate TCP printer output", async () => {
  const targetStates = new Map<string, "printed" | "ambiguous">();
  const key = "server:job-lost-ack:tcp://127.0.0.1:9100";
  let claimCount = 0;
  let completionCount = 0;
  let physicalPrints = 0;
  const failureOutcomes: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/dispatching")) return jsonResponse({});
    if (url.endsWith("/printers")) {
      return jsonResponse([
        {
          id: "tcp-printer",
          name: "Kitchen TCP",
          status: "ONLINE",
          metadata: { host: "127.0.0.1", port: 9100, paperWidthMm: 58 },
        },
      ]);
    }
    if (url.endsWith("/print-jobs/claim")) {
      claimCount += 1;
      if (claimCount > 2) return jsonResponse(null);
      return jsonResponse({
        id: "job-lost-ack",
        receiptId: "receipt-lost-ack",
        leaseToken: `lease-${claimCount}`,
        receipt: { receiptNumber: "R-1", documentType: "RECEIPT" },
        printer: {
          id: "tcp-printer",
          name: "Kitchen TCP",
          metadata: { host: "127.0.0.1", port: 9100, paperWidthMm: 58 },
        },
      });
    }
    if (url.endsWith("/receipts/receipt-lost-ack")) {
      return jsonResponse({
        receiptNumber: "R-1",
        documentType: "RECEIPT",
        escpos: { commands: [{ type: "text", value: "Order R-1" }] },
      });
    }
    if (url.endsWith("/complete")) {
      completionCount += 1;
      if (completionCount === 1) throw new Error("server acknowledgement lost");
      return jsonResponse({ id: "job-lost-ack", status: "SUBMITTED" });
    }
    if (url.endsWith("/fail")) {
      const body = JSON.parse(String(init?.body)) as { outcome?: string };
      failureOutcomes.push(body.outcome ?? "FAILED");
      throw new Error("failure acknowledgement lost");
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  const localQueue = {
    claim: () => null,
    complete: () => undefined,
    fail: () => undefined,
    wasPrinted: () => false,
    wasTargetPrinted: (
      _scope: "local" | "server",
      _jobId: string,
      name: string,
    ) => targetStates.get(`server:job-lost-ack:${name}`) === "printed",
    wasTargetAmbiguous: (
      _scope: "local" | "server",
      _jobId: string,
      name: string,
    ) => targetStates.get(`server:job-lost-ack:${name}`) === "ambiguous",
    markTargetPrinted: (
      _scope: "local" | "server",
      _jobId: string,
      name: string,
    ) => targetStates.set(`server:job-lost-ack:${name}`, "printed"),
    markTargetAmbiguous: (
      _scope: "local" | "server",
      _jobId: string,
      name: string,
    ) => targetStates.set(`server:job-lost-ack:${name}`, "ambiguous"),
    clearTargetAmbiguous: (
      _scope: "local" | "server",
      _jobId: string,
      name: string,
    ) => {
      const targetKey = `server:job-lost-ack:${name}`;
      if (targetStates.get(targetKey) === "ambiguous")
        targetStates.delete(targetKey);
    },
  };
  const createWorkerWithPersistentQueue = () => {
    const worker = new DesktopPrintWorker({
      apiUrl: "https://api.example.test/api/v1",
      printerHost: null,
      agentId: "desktop-device-1",
      deviceId: "device-1",
      deviceToken: "device-secret",
      localQueue,
      fetchImpl,
      socketImpl: async (_host, _port, payload) => {
        if (payload?.length) physicalPrints += 1;
      },
    });
    worker.setAuthorization("Bearer test-token");
    return worker;
  };

  await createWorkerWithPersistentQueue().tick();
  assert.equal(physicalPrints, 1);
  assert.equal(failureOutcomes[0], "AMBIGUOUS");
  assert.equal(targetStates.get(key), "printed");

  await createWorkerWithPersistentQueue().tick();
  assert.equal(physicalPrints, 1);
  assert.equal(completionCount, 2);
  assert.equal(claimCount, 3);
});

test("partial server fan-out success is marked ambiguous instead of replaying every printer", async () => {
  const targetStates = new Map<string, "printed" | "ambiguous">();
  let claims = 0;
  let printed = 0;
  let completed = 0;
  let failureOutcome: string | undefined;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Till A", displayName: "Till A", roles: ["RECEIPT"] },
      { name: "Till B", displayName: "Till B", roles: ["RECEIPT"] },
    ],
    printSystem: async (name) => {
      if (name === "Till B") throw new Error("Windows queue is offline");
      printed += 1;
    },
    localQueue: {
      claim: () => null,
      complete: () => undefined,
      fail: () => undefined,
      wasPrinted: () => false,
      wasTargetPrinted: (_scope, jobId, name) =>
        targetStates.get(`${jobId}:${name}`) === "printed",
      wasTargetAmbiguous: (_scope, jobId, name) =>
        targetStates.get(`${jobId}:${name}`) === "ambiguous",
      markTargetPrinted: (_scope, jobId, name) =>
        targetStates.set(`${jobId}:${name}`, "printed"),
      markTargetAmbiguous: (_scope, jobId, name) =>
        targetStates.set(`${jobId}:${name}`, "ambiguous"),
      clearTargetAmbiguous: (_scope, jobId, name) => {
        if (targetStates.get(`${jobId}:${name}`) === "ambiguous") {
          targetStates.delete(`${jobId}:${name}`);
        }
      },
    },
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/dispatching")) return jsonResponse({});
      if (url.endsWith("/printers")) return jsonResponse([]);
      if (url.endsWith("/print-jobs/claim")) {
        claims += 1;
        return jsonResponse(
          claims === 1
            ? {
                id: "partial-fanout",
                receiptId: "partial-receipt",
                leaseToken: "lease-partial",
                payload: {
                  documentType: "RECEIPT",
                  orderNumber: "M-104",
                  items: [{ name: "Lavash", quantity: "1", total: "39000" }],
                },
                printer: null,
              }
            : null,
        );
      }
      if (url.endsWith("/complete")) {
        completed += 1;
        return jsonResponse({});
      }
      if (url.endsWith("/fail")) {
        failureOutcome = (
          JSON.parse(String(init?.body)) as { outcome?: string }
        ).outcome;
        return jsonResponse({});
      }
      throw new Error(`Unexpected request: ${url}`);
    },
  });
  worker.setAuthorization("Bearer test-token");

  await worker.tick();

  assert.equal(printed, 1);
  assert.equal(completed, 0);
  assert.equal(failureOutcome, "AMBIGUOUS");
  assert.equal(targetStates.get("partial-fanout:Till A"), "printed");
  assert.equal(targetStates.has("partial-fanout:Till B"), false);
});

function createWorker(fetchImpl: typeof fetch): DesktopPrintWorker {
  return new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    deviceToken: "device-secret",
    fetchImpl,
  });
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

test("hung Windows printer is timed out as ambiguous and holds only its queue until the adapter settles", async () => {
  const jobs = [
    {
      id: "hung-job",
      logicalKey: "order-hung:RECEIPT",
      branchId: "branch-1",
      documentType: "RECEIPT",
      payloadJson: validOfflinePrintPayload("order-hung"),
      attempts: 1,
    },
    {
      id: "next-job",
      logicalKey: "order-next:RECEIPT",
      branchId: "branch-1",
      documentType: "RECEIPT",
      payloadJson: validOfflinePrintPayload("order-next"),
      attempts: 1,
    },
  ];
  const failures: Array<{ id: string; error: string; ambiguous?: boolean }> =
    [];
  const completed: string[] = [];
  const printedTargets = new Set<string>();
  const ambiguousTargets = new Set<string>();
  const printedOrders: string[] = [];
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    printTimeoutMs: 15,
    systemPrinters: [
      { name: "Till A", displayName: "Till A", roles: ["RECEIPT"] },
    ],
    printSystem: async (_name, receipt) => {
      if (receipt.orderId === "order-hung") return pending;
      printedOrders.push(receipt.orderId ?? "");
    },
    localQueue: {
      claim: () => jobs.shift() ?? null,
      complete: (id) => completed.push(id),
      fail: (id, error, ambiguous) => failures.push({ id, error, ambiguous }),
      wasPrinted: () => false,
      wasTargetPrinted: (scope, jobId, name) =>
        printedTargets.has(scope + ":" + jobId + ":" + name),
      markTargetPrinted: (scope, jobId, name) => {
        const key = scope + ":" + jobId + ":" + name;
        printedTargets.add(key);
        ambiguousTargets.delete(key);
      },
      markTargetAmbiguous: (scope, jobId, name) =>
        ambiguousTargets.add(scope + ":" + jobId + ":" + name),
    },
  });

  const startedAt = Date.now();
  await worker.tick();

  assert.ok(Date.now() - startedAt < 500);
  assert.equal(failures.length, 1);
  assert.equal(failures[0]?.id, "hung-job");
  assert.equal(failures[0]?.ambiguous, true);
  assert.match(failures[0]?.error ?? "", /qog'ozni tekshir/i);
  assert.deepEqual([...ambiguousTargets], ["local:hung-job:Till A"]);
  await worker.tick();
  assert.deepEqual(completed, []);
  assert.deepEqual(printedOrders, []);
  assert.equal(jobs.length, 1);
  release();
  await pending;
  await worker.tick();
  // Adapter finally releases ownership after its promise settles.
  await worker.tick();
  assert.deepEqual(completed, ["next-job"]);
  assert.deepEqual(printedOrders, ["order-next"]);
});

test("noaniq printer faqat operator qayta yuborganda chop etiladi", async () => {
  const targetStates = new Map<string, "printed" | "ambiguous">([
    ["Till A", "printed"],
    ["Till B", "ambiguous"],
  ]);
  const printed: string[] = [];
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Till A", displayName: "Till A", roles: ["RECEIPT"] },
      { name: "Till B", displayName: "Till B", roles: ["RECEIPT"] },
    ],
    printSystem: async (name) => {
      printed.push(name);
    },
    localQueue: {
      claim: () => null,
      complete: () => undefined,
      fail: () => undefined,
      wasPrinted: () => false,
      wasTargetPrinted: (_scope, _jobId, name) =>
        targetStates.get(name) === "printed",
      wasTargetAmbiguous: (_scope, _jobId, name) =>
        targetStates.get(name) === "ambiguous",
      markTargetPrinted: (_scope, _jobId, name) =>
        targetStates.set(name, "printed"),
      markTargetAmbiguous: (_scope, _jobId, name) =>
        targetStates.set(name, "ambiguous"),
    },
  });
  const printTargets = (
    worker as unknown as {
      printSystemTargets: (
        scope: "server",
        jobId: string,
        targets: Array<{ name: string; displayName: string; roles: string[] }>,
        receipt: { documentType: string; content: Record<string, unknown> },
        allowAmbiguousRetry?: boolean,
      ) => Promise<boolean>;
    }
  ).printSystemTargets.bind(worker);
  const targets = [
    { name: "Till A", displayName: "Till A", roles: ["RECEIPT"] },
    { name: "Till B", displayName: "Till B", roles: ["RECEIPT"] },
  ];
  const receipt = {
    documentType: "RECEIPT",
    content: { documentType: "RECEIPT" },
  };

  await assert.rejects(
    printTargets("server", "ambiguous-job", targets, receipt),
    /oldingi chop etish natijasi noaniq/i,
  );
  assert.deepEqual(printed, []);

  await printTargets("server", "ambiguous-job", targets, receipt, true);
  assert.deepEqual(printed, ["Till B"]);
  assert.equal(targetStates.get("Till B"), "printed");
});

test("fan-out retry skips printers already confirmed successful", async () => {
  const job = {
    id: "fanout-job",
    logicalKey: "order-fanout:RECEIPT",
    branchId: "branch-1",
    documentType: "RECEIPT",
    payloadJson: validOfflinePrintPayload("order-fanout"),
    attempts: 1,
  };
  const printedTargets = new Set<string>();
  const printed: string[] = [];
  let phase = 0;
  let failed = false;
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    printTimeoutMs: 30,
    systemPrinters: [
      { name: "Till A", displayName: "Till A", roles: ["RECEIPT"] },
      { name: "Till B", displayName: "Till B", roles: ["RECEIPT"] },
    ],
    printSystem: async (name) => {
      printed.push(name);
      if (name === "Till B" && !failed) {
        failed = true;
        throw new Error("Printer offline");
      }
    },
    localQueue: {
      claim: () => {
        if (phase === 0) {
          phase = 1;
          return job;
        }
        if (phase === 2) {
          phase = 3;
          return job;
        }
        return null;
      },
      complete: () => undefined,
      fail: () => undefined,
      wasPrinted: () => false,
      wasTargetPrinted: (_scope, jobId, name) =>
        printedTargets.has(jobId + ":" + name),
      markTargetPrinted: (_scope, jobId, name) =>
        printedTargets.add(jobId + ":" + name),
    },
  });

  await worker.tick();
  phase = 2;
  await worker.tick();

  assert.deepEqual(printed, ["Till A", "Till B", "Till B"]);
});

test("TCP send timeout is reported as an ambiguous printer result", async () => {
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    printTimeoutMs: 12,
    socketImpl: () => new Promise<void>(() => {}),
  });
  const send = (
    worker as unknown as {
      send: (
        commands: Array<Record<string, unknown>>,
        host: string,
        port: number,
        paperWidthMm: number,
      ) => Promise<void>;
    }
  ).send.bind(worker);

  await assert.rejects(
    () => send([{ type: "line", value: "test" }], "printer.local", 9100, 80),
    (error: unknown) =>
      error instanceof Error &&
      "code" in error &&
      error.code === "PRINT_OUTCOME_UNKNOWN",
  );
});

test("local shift report prints to every assigned report printer and not other roles", async () => {
  const printed: string[] = [];
  let claimed = false;
  let completed = false;
  const job = {
    id: "shift-report-job",
    logicalKey: "shift-report:shift-1:request-1",
    branchId: "branch-1",
    documentType: "SHIFT_REPORT",
    payloadJson: JSON.stringify({
      documentType: "SHIFT_REPORT",
      shift: {
        id: "shift-1",
        shiftNumber: 9,
        branch: { id: "branch-1", name: "Sergeli" },
      },
      orders: [
        {
          id: "order-1",
          orderNumber: "M-1",
          status: "SERVED",
          total: "17000",
          items: [{ productName: "Lavash", quantity: "1" }],
        },
      ],
    }),
    attempts: 1,
  };
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Kitchen", displayName: "Kitchen", roles: ["KITCHEN"] },
      { name: "Receipt", displayName: "Receipt", roles: ["RECEIPT"] },
      { name: "Report A", displayName: "Report A", roles: ["SHIFT_REPORT"] },
      { name: "Report B", displayName: "Report B", roles: ["SHIFT_REPORT"] },
    ],
    printSystem: async (name, receipt) => {
      assert.equal(receipt.documentType, "SHIFT_REPORT");
      printed.push(name);
    },
    localQueue: {
      claim: (roles) => {
        assert.ok(roles.includes("SHIFT_REPORT"));
        if (claimed) return null;
        claimed = true;
        return job;
      },
      markPrinting: () => "attempt-1",
      complete: () => {
        completed = true;
      },
      fail: (_id, error) => assert.fail(error),
      wasPrinted: () => false,
    },
  });

  await worker.tick();

  assert.deepEqual(printed.sort(), ["Report A", "Report B"]);
  assert.equal(completed, true);
});
function validOfflinePrintPayload(orderId: string, documentType = "RECEIPT"): string {
  return JSON.stringify({
    documentType,
    orderId,
    orderNumber: "OFFLINE-" + orderId,
    displayOrderNumber: "101",
    items: [{ name: "Sinov mahsuloti", quantity: "1", total: "100.00" }],
    total: "100.00",
  });
}

test("incomplete local receipts are rejected before printing", async () => {
  let claimed = false;
  let printCalls = 0;
  const failures: string[] = [];
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Till A", displayName: "Till A", roles: ["RECEIPT"] },
    ],
    printSystem: async () => {
      printCalls += 1;
    },
    localQueue: {
      claim: () => {
        if (claimed) return null;
        claimed = true;
        return {
          id: "invalid-local-receipt",
          logicalKey: "invalid-local-receipt:RECEIPT",
          branchId: "branch-1",
          documentType: "RECEIPT",
          payloadJson: JSON.stringify({ orderId: "invalid-local-receipt" }),
          attempts: 0,
        };
      },
      complete: () => undefined,
      fail: (_id, error) => failures.push(error),
      wasPrinted: () => false,
    },
  });

  await worker.tick();

  assert.equal(printCalls, 0);
  assert.match(failures[0] ?? "", /Chek mazmuni to'liq emas/);
});

test("targeted reprint sends the original content to exactly the selected Windows queue", async () => {
  for (const target of ["KITCHEN", "RECEIPT"] as const) {
    const devices = [
      { name: "Kitchen Test", displayName: "Kitchen Test", roles: ["KITCHEN"] },
      { name: "Cashier Test", displayName: "Cashier Test", roles: ["RECEIPT"] },
    ];
    const expected = devices.find((printer) => printer.roles.includes(target))!.name;
    const prints: string[] = [];
    let claimed = false;
    const worker = new DesktopPrintWorker({
      apiUrl: "https://api.example.test/api/v1",
      printerHost: null,
      agentId: "desktop-device-1",
      deviceId: "device-1",
      systemPrinters: devices,
      printSystem: async (device, printed) => {
        prints.push(device);
        assert.equal(printed.content?.documentType, "RECEIPT");
        assert.equal(printed.content?.__bestteamReprintTarget, undefined);
      },
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith("/printers")) return jsonResponse([{
          id: "target-printer", name: expected, status: "ONLINE",
          metadata: { printRoles: [target] },
        }]);
        if (url.endsWith("/print-jobs/claim")) {
          assert.equal(new Headers(init?.headers).get("x-mazetto-targeted-reprint"), "1");
          const body = JSON.parse(String(init?.body)) as { printerIds: string[] };
          if (claimed || !body.printerIds.includes("target-printer")) return jsonResponse(null);
          claimed = true;
          return jsonResponse({
            id: "reprint-fixture", receiptId: "receipt-a", leaseToken: "lease-a",
            payload: {
              documentType: "RECEIPT", orderNumber: "M-1",
              items: [{ name: "Lavash", quantity: "1", total: "36000" }],
              __bestteamAllowLocalReprint: true, __bestteamReprintTarget: target,
            },
            receipt: { orderId: "order-a" }, printer: { id: "target-printer", name: expected, metadata: {} },
          });
        }
        if (url.endsWith("/dispatching") || url.endsWith("/complete")) return jsonResponse({});
        throw new Error(`Unexpected request: ${url}`);
      },
    });
    worker.setAuthorization("Bearer test-token");
    await worker.tick();
    assert.deepEqual(prints, [expected]);
  }
});


test("desktop processes a COD slip and later sale on the till, but preparation on the kitchen printer", async () => {
  const outputs: string[] = [];
  const documents = ["ORDER_SLIP", "KITCHEN", "RECEIPT"];
  const worker = new DesktopPrintWorker({
    apiUrl: "https://api.example.test/api/v1",
    printerHost: null,
    agentId: "desktop-device-1",
    deviceId: "device-1",
    systemPrinters: [
      { name: "Till", displayName: "Till", roles: ["RECEIPT"] },
      { name: "Kitchen", displayName: "Kitchen", roles: ["KITCHEN"] },
    ],
    printSystem: async (name, receipt) => { outputs.push(name + ":" + receipt.content?.documentType); },
    fetchImpl: async (input, init) => {
      const path = String(input);
      if (path.endsWith("/printers")) return jsonResponse([]);
      if (path.endsWith("/claim")) {
        const headers = new Headers(init?.headers);
        assert.equal(headers.get("x-mazetto-order-slip"), "1");
        const documentType = documents.shift();
        return jsonResponse(documentType ? { id: documentType, receiptId: documentType, orderId: "42", leaseToken: "lease", payload: {
          documentType, orderNumber: "42", items: [{ name: "Lavash", quantity: "1" }],
        } } : null);
      }
      if (path.endsWith("/dispatching") || path.endsWith("/complete")) return jsonResponse({});
      assert.fail("Unexpected print endpoint: " + path);
    },
  });
  worker.setAuthorization("Bearer test-token");
  await worker.tick();
  assert.deepEqual(outputs, ["Till:ORDER_SLIP", "Kitchen:KITCHEN", "Till:RECEIPT"]);
});

test("isolates a missing Windows callback and drains 30 mixed jobs without duplicates", async () => {
  const jobs = ["RECEIPT", "KITCHEN"].flatMap((documentType) =>
    Array.from({ length: 15 }, (_, index) => ({
      id: documentType + index,
      receiptId: documentType + index,
      leaseToken: "test",
      payload: { documentType, orderNumber: documentType + index, items: [{ name: "Meal" }] },
    })),
  );
  const sent: string[] = [];
  const completed: string[] = [];
  const ambiguous: string[] = [];
  let releaseKitchen!: () => void;
  const pendingCallback = new Promise<void>((resolve) => { releaseKitchen = resolve; });
  let releaseHealthy!: () => void;
  const healthyWhileKitchenBusy = new Promise<void>((resolve) => { releaseHealthy = resolve; });
  const worker = new DesktopPrintWorker({
    apiUrl: "https://example.test",
    printerHost: null,
    agentId: "agent",
    deviceId: "desktop",
    printTimeoutMs: 250,
    systemPrinters: [
      { name: "USB till", displayName: "USB till", roles: ["RECEIPT"] },
      { name: "Kitchen LAN", displayName: "Kitchen LAN", roles: ["KITCHEN"] },
    ],
    printSystem: async (name, receipt) => {
      const order = String(receipt.content?.orderNumber);
      sent.push(order);
      if (order === "KITCHEN0") await pendingCallback;
      if (name === "USB till") releaseHealthy();
    },
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/printers") return Response.json([]);
      if (url.pathname.endsWith("/claim")) {
        const body = JSON.parse(String(init?.body)) as { unassignedRoutes: string[] };
        assert.equal(body.unassignedRoutes.length, 1);
        const index = jobs.findIndex((job) => body.unassignedRoutes.includes(job.payload.documentType));
        return Response.json(index < 0 ? null : jobs.splice(index, 1)[0]);
      }
      const [, , , id, operation] = url.pathname.split("/");
      if (operation === "complete") completed.push(id!);
      if (operation === "fail") {
        assert.equal(JSON.parse(String(init?.body)).outcome, "AMBIGUOUS");
        ambiguous.push(id!);
      }
      return Response.json({});
    },
  });
  worker.setAuthorization("Bearer test");
  await worker.poll();
  await healthyWhileKitchenBusy;
  // Exercise the production poll entry point across multiple lane quotas,
  // before the kitchen operation even times out, not merely afterward.
  for (let i = 0; i < 8; i += 1) {
    await worker.poll();
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  assert.equal(completed.length, 15, "healthy till drains while the other driver is still active");
  assert.deepEqual(ambiguous, []);
  // Wait for the worker timeout, but keep the underlying adapter busy.
  await worker.tick();
  assert.deepEqual(ambiguous, ["KITCHEN0"]);
  await worker.poll();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(sent.filter((id) => id.startsWith("KITCHEN")), ["KITCHEN0"]);
  releaseKitchen();
  await pendingCallback;
  for (let i = 0; i < 9; i += 1) await worker.tick();
  assert.equal(jobs.length, 0);
  assert.equal(completed.length, 29);
  assert.equal(sent.length, 30);
  assert.equal(new Set(sent).size, 30);
  assert.deepEqual(sent.filter((id) => id.startsWith("KITCHEN")),
    Array.from({ length: 15 }, (_, index) => "KITCHEN" + index));
});

test("config and session changes cannot reroute an in-flight dispatch, and stop waits for its disposition", async () => {
  for (const change of ["printer", "session", "stop"] as const) {
    let releaseDispatch!: () => void;
    const dispatchHeld = new Promise<void>((resolve) => { releaseDispatch = resolve; });
    let started!: () => void;
    const dispatchStarted = new Promise<void>((resolve) => { started = resolve; });
    const writes: string[] = [];
    let claims = 0;
    let issued = false;
    let stopped = false;
    const worker = new DesktopPrintWorker({
      apiUrl: "https://example.test",
      printerHost: null,
      agentId: "agent",
      deviceId: "desktop",
      systemPrinters: [
        { name: "Old till", displayName: "Old till", roles: ["RECEIPT"] },
        { name: "Kitchen", displayName: "Kitchen", roles: ["KITCHEN"] },
      ],
      printSystem: async (name) => { writes.push(name); },
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.endsWith("/printers")) return Response.json([]);
        if (url.endsWith("/claim")) {
          claims += 1;
          const routes = JSON.parse(String(init?.body)).unassignedRoutes as string[];
          if (issued || !routes.includes("RECEIPT")) return Response.json(null);
          issued = true;
          return Response.json({
            id: "receipt", leaseToken: "lease", receiptId: "receipt",
            payload: { documentType: "RECEIPT", orderNumber: "1", items: [{ name: "Meal" }] },
          });
        }
        if (url.endsWith("/dispatching")) { started(); await dispatchHeld; return Response.json({}); }
        if (url.endsWith("/fail")) {
          assert.equal(new Headers(init?.headers).get("authorization"), "Bearer original");
          assert.equal(JSON.parse(String(init?.body)).outcome, undefined);
          return Response.json({});
        }
        assert.fail("Unexpected request: " + url);
      },
    });
    worker.setAuthorization("Bearer original");
    await worker.poll();
    await dispatchStarted;
    if (change === "printer") {
      worker.configureSystemPrinters([{ name: "New till", displayName: "New till", roles: ["RECEIPT", "KITCHEN"] }]);
      const originalClaims = claims;
      await worker.poll();
      assert.equal(claims, originalClaims, "legacy scheduler must wait for isolated lease");
    } else if (change === "session") {
      worker.setAuthorization("Bearer different");
      worker.setAuthorization("Bearer original");
    }
    const settled = change === "stop"
      ? worker.stop().then(() => { stopped = true; })
      : worker.tick();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(stopped, false, "shutdown must wait for durable disposition");
    releaseDispatch();
    await settled;
    assert.deepEqual(writes, []);
    await worker.stop();
  }
});
