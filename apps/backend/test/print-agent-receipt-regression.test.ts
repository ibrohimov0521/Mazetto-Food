import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { queuePrintJobsForReceipt } from "../src/modules/receipts/receipt-writer";
import { receiptOrderTypeCommands } from "../src/modules/receipts/receipts.service";

const receiptDto = readFileSync(
  "src/modules/receipts/dto/list-receipts.dto.ts",
  "utf8",
);
const receiptService = readFileSync(
  "src/modules/receipts/receipts.service.ts",
  "utf8",
);
const printAgent = readFileSync("../print-agent/src/main.ts", "utf8");
const printJobRunner = readFileSync(
  "../print-agent/src/print-job-runner.ts",
  "utf8",
);
const receiptWriter = readFileSync(
  "src/modules/receipts/receipt-writer.ts",
  "utf8",
);
const backendDockerfile = readFileSync("Dockerfile", "utf8");
const printQueueBootstrap = readFileSync(
  "scripts/ensure-print-queue.mjs",
  "utf8",
);

test("receipt polling can ask the backend for unprinted receipts only", () => {
  assert.match(receiptDto, /printed\?: boolean/);
  assert.match(
    receiptDto,
    /value === "true" \? true : value === "false" \? false/,
  );
  assert.match(
    receiptService,
    /typeof query\.printed === "boolean" \? \{ printed: query\.printed \}/,
  );
  assert.match(
    printAgent,
    /new URLSearchParams\(\{ limit: "50", printed: "false" \}\)/,
  );
});

test("print agent marks a receipt printed only after an adapter succeeds", () => {
  assert.match(
    printAgent,
    /if \(agentConfig\.dryRun\)[\s\S]*?return;[\s\S]*?await sendToPrinter\(agentConfig, receipt\);[\s\S]*?\/receipts\/\$\{encodeURIComponent\(receipt\.id\)\}\/print/,
  );
  assert.match(printAgent, /agentConfig\.mode === "file"/);
  assert.match(printAgent, /agentConfig\.mode === "tcp"/);
  assert.match(
    printAgent,
    /catch \(error\) \{[\s\S]*?console\.error\(`Print failed for/,
  );
});

test("durable queue is explicitly enabled and the agent completes only its leased job", () => {
  assert.match(receiptWriter, /MAZETTO_DURABLE_PRINT_JOBS !== "false"/);
  assert.match(receiptWriter, /tx\.printJob\.create/);
  assert.match(
    printAgent,
    /MAZETTO_PRINT_PROTOCOL === "jobs" \? "jobs" : "receipts"/,
  );
  assert.match(printAgent, /await pollPrintJob\(/);
  assert.match(printJobRunner, /\/receipts\/print-jobs\/claim/);
  assert.match(printJobRunner, /\/complete/);
  assert.match(printJobRunner, /leaseToken: job\.leaseToken/);
  assert.match(printJobRunner, /printerIds: config\.printerIds/);
  assert.match(printJobRunner, /error instanceof AmbiguousPrintError/);
  assert.match(printJobRunner, /outcome =\s*error instanceof AmbiguousPrintError/);
  assert.match(
    printAgent,
    /Durable print queue is not claimed in dry-run mode/,
  );
});

test("customer and kitchen documents use separate durable print routes", () => {
  assert.match(
    receiptWriter,
    /"RECEIPT"\s*\|\s*"KITCHEN"\s*\|\s*"CANCELLATION"\s*\|\s*"REFUND"/,
  );
  assert.match(receiptWriter, /documentType === "KITCHEN"/);
  assert.match(receiptService, /isKitchen/);
  assert.match(receiptService, /OSHXONA BUYURTMASI/);
  assert.match(receiptService, /!isKitchen \? \(isOrderSlip \? \[\] : paymentCommands\)/);
});

test("kitchen ticket goes only to printers explicitly assigned the kitchen role", async () => {
  const jobs: { printerId: string | null }[] = [];
  const printers = [
    { id: "legacy-cashier", type: "THERMAL", metadata: null },
    { id: "cashier", type: "THERMAL", metadata: { printRoles: ["RECEIPT"] } },
    { id: "kitchen", type: "THERMAL", metadata: { printRoles: ["KITCHEN"] } },
  ];
  const tx = {
    $executeRaw: async () => 1,
    printer: { findMany: async () => printers },
    printJob: {
      create: async ({ data }: { data: { printerId: string | null } }) =>
        jobs.push(data),
      createMany: async ({ data }: { data: { printerId: string | null }[] }) =>
        jobs.push(...data),
    },
  };
  await queuePrintJobsForReceipt(tx as never, {
    id: "kitchen-receipt",
    branchId: "branch-1",
    content: { documentType: "KITCHEN" },
  });
  assert.deepEqual(
    jobs.map((job) => job.printerId),
    ["kitchen"],
  );
});

test("receipt output is localized for order type, time and quantities", () => {
  assert.match(receiptWriter, /orderTypeLabel\(order\.type\)/);
  assert.match(receiptWriter, /formatTashkentDateTime\(new Date\(\)\)/);
  assert.match(receiptWriter, /formatQuantity\(item\.quantity\)/);
  assert.match(receiptService, /formatReceiptOrderType/);
  assert.match(receiptService, /formatReceiptDateTime/);
  assert.match(receiptService, /formatReceiptQuantity/);
});

test("hall and takeaway use the same emphasis on receipt and kitchen commands", () => {
  const orderTypes = [
    ["Olib ketish", "Olib ketish"],
    ["TAKEAWAY", "Olib ketish"],
    ["PICKUP", "Olib ketish"],
    ["Zal", "Zal"],
    ["Zalda", "Zalda"],
    ["DINE_IN", "Zal"],
  ] as const;
  for (const [orderType, label] of orderTypes) {
    const expected = [{ type: "text", value: label, emphasis: "takeaway" }];
    assert.deepEqual(receiptOrderTypeCommands(orderType, false), expected);
    assert.deepEqual(receiptOrderTypeCommands(orderType, true), expected);
  }
  assert.deepEqual(receiptOrderTypeCommands("DELIVERY", true), [{ type: "text", value: "Turi: Yetkazib berish" }]);
  assert.deepEqual(receiptOrderTypeCommands("DELIVERY", false), []);
});

test("receipt payload carries optional customer details for configurable fields", () => {
  assert.match(receiptWriter, /customerName: order\.customerName/);
  assert.match(receiptWriter, /customerPhone: order\.customerPhone/);
  assert.match(receiptWriter, /address: order\.deliveryAddress/);
});

test("production startup migrates the print queue and restores old unprinted receipts", () => {
  assert.match(backendDockerfile, /ensure-print-queue\.mjs/);
  assert.doesNotMatch(backendDockerfile, /prisma:migrate:deploy/);
  assert.match(printQueueBootstrap, /CREATE TABLE IF NOT EXISTS "print_jobs"/);
  assert.match(
    printQueueBootstrap,
    /CREATE TABLE IF NOT EXISTS "print_attempts"/,
  );
  assert.match(
    receiptService,
    /await this\.restoreMissingPrintJobs\(tenantId, branchId\)/,
  );
  assert.match(
    receiptService,
    /await this\.restoreMissingPrintJobsOnIdleClaim\(tenantId, scopedBranchId\)/,
  );
  assert.match(
    receiptService,
    /printed: false,[\s\S]*?printJobs: \{ none: \{\} \}/,
  );
  assert.match(
    receiptService,
    /if \(!existingJob\) await queuePrintJobsForReceipt\(tx, receipt\)/,
  );
});
test("receipt queues retain jobs for active offline printers too", async () => {
  const jobs: { printerId: string | null }[] = [];
  const printerFilters: Record<string, unknown>[] = [];
  const printers = [
    {
      id: "front-online",
      type: "THERMAL",
      status: "ONLINE",
      isActive: true,
      metadata: { printRoles: ["RECEIPT"] },
    },
    {
      id: "front-offline",
      type: "THERMAL",
      status: "OFFLINE",
      isActive: true,
      metadata: { printRoles: ["RECEIPT"] },
    },
  ];
  const tx = {
    $executeRaw: async () => 1,
    printer: {
      findMany: async (args: { where: Record<string, unknown> }) => {
        printerFilters.push(args.where);
        return printers;
      },
    },
    printJob: {
      create: async ({ data }: { data: { printerId: string | null } }) =>
        jobs.push(data),
      createMany: async ({
        data,
      }: {
        data: { printerId: string | null }[];
      }) => jobs.push(...data),
    },
  };
  await queuePrintJobsForReceipt(tx as never, {
    id: "multi-printer-receipt",
    branchId: "branch-1",
    content: { documentType: "RECEIPT" },
  });

  assert.deepEqual(printerFilters, [
    { branchId: "branch-1", isActive: true },
    {
      branchId: "branch-1",
      isActive: true,
      id: { in: ["front-offline", "front-online"] },
    },
  ]);
  assert.deepEqual(
    jobs.map((job) => job.printerId).sort(),
    ["front-offline", "front-online"],
  );
});
