import assert from "node:assert/strict";
import test from "node:test";
import { KitchenTicketStatus as Ticket, OrderSource as Source, OrderStatus as Status, OrderType as Type, Prisma } from "@prisma/client";
import { TvDevicesService } from "../src/modules/tv-devices/tv-devices.service";

type Row = {
  id: string;
  orderNumber: string;
  displayOrderNumber: string;
  tenantId: string;
  branchId: string;
  source: Source;
  status: Status;
  type: Type;
  kitchenTickets: { status: Ticket }[];
};

function row(id: string, type: Type, statuses: Ticket[], overrides: Partial<Row> = {}): Row {
  return {
    id, type, orderNumber: id, displayOrderNumber: `#${id}`,
    tenantId: "tenant-a", branchId: "branch-a", source: Source.POS, status: Status.READY,
    kitchenTickets: statuses.map((status) => ({ status })), ...overrides,
  };
}

function fixture(
  rows: Row[],
  settings: { displayTypes: Type[]; announceTypes: Type[]; soundEnabled: boolean } = {
    displayTypes: [Type.DINE_IN, Type.TAKEAWAY, Type.DELIVERY],
    announceTypes: [Type.DINE_IN, Type.TAKEAWAY, Type.DELIVERY],
    soundEnabled: true,
  },
) {
  let readyQuery: Prisma.OrderFindManyArgs | undefined;
  const db = {
    tvDevice: { findFirst: async () => ({
      id: "tv", branchId: "branch-a", branch: { isActive: true },
      displaySources: [Source.POS], lastSeenAt: new Date(), ...settings,
    }) },
    tenantFeature: { findFirst: async () => ({ id: "feature" }) },
    order: { findMany: async (query: Prisma.OrderFindManyArgs) => {
      if (query.where?.status !== Status.READY) {
        assert.equal(query.where?.tenantId, "tenant-a");
        assert.equal(query.where?.branchId, "branch-a");
        assert.deepEqual(query.where?.type, { in: settings.displayTypes });
        return rows.filter((r) => r.tenantId === "tenant-a" && r.branchId === "branch-a" &&
          r.status === Status.PREPARING && r.source === Source.POS && settings.displayTypes.includes(r.type));
      }
      readyQuery = query;
      assert.deepEqual(query.where, {
        tenantId: "tenant-a", branchId: "branch-a", type: { in: settings.displayTypes },
        source: { in: [Source.POS] }, status: Status.READY,
      });
      const relation = query.select?.kitchenTickets;
      assert.deepEqual(relation, {
        where: { status: { not: Ticket.CANCELLED } },
        select: { status: true },
      });
      return rows.filter((r) => r.tenantId === "tenant-a" && r.branchId === "branch-a" &&
        r.status === Status.READY && r.source === Source.POS && settings.displayTypes.includes(r.type))
        .map((r) => ({
          ...r, kitchenTickets: r.kitchenTickets.filter(({ status }) => status !== Ticket.CANCELLED),
        }));
    } },
  };
  const svc = new TvDevicesService({
    $transaction: async (fn: (tx: typeof db) => Promise<unknown>) => fn(db),
  } as never);
  return {
    board: async () => {
      const board = await svc.board("tenant-a", "Bearer " + "A".repeat(43));
      assert.equal(readyQuery?.take, 48);
      return board;
    },
  };
}

test("delivery handoff stops selective TV audio while preserving the visible READY row", async () => {
  const delivery = row("02", Type.DELIVERY, [Ticket.READY]);
  const partial = row("04", Type.DELIVERY, [Ticket.COMPLETED, Ticket.READY]);
  const rows = [
    row("01", Type.TAKEAWAY, [Ticket.READY]),
    delivery,
    row("03", Type.DELIVERY, []),
    partial,
    row("05", Type.DELIVERY, [Ticket.CANCELLED]),
    row("06", Type.DINE_IN, [Ticket.READY]),
  ];
  const { board } = fixture(rows);
  assert.deepEqual((await board()).ready.map(({ announce }) => announce), [true, true, true, true, true, true]);
  delivery.kitchenTickets = [{ status: Ticket.COMPLETED }];
  partial.kitchenTickets = [{ status: Ticket.COMPLETED }, { status: Ticket.CANCELLED }];
  const snapshot = await board();
  assert.equal(snapshot.selectiveSound, true);
  // The old single global sound switch remains untouched.
  assert.equal(snapshot.soundEnabled, true);
  assert.deepEqual(snapshot.ready, [
    { id: "01", number: "#01", announce: true },
    { id: "02", number: "#02", delivery: true, announce: false },
    { id: "03", number: "#03", delivery: true, announce: true },
    { id: "04", number: "#04", delivery: true, announce: false },
    { id: "05", number: "#05", delivery: true, announce: true },
    { id: "06", number: "#06", announce: true },
  ]);
  delivery.status = Status.SERVED;
  assert.equal((await board()).ready.some(({ id }) => id === "02"), false);
});

test("branch, tenant, source, type and selective sound filters stay in force", async () => {
  const { board } = fixture([
    row("01", Type.TAKEAWAY, [Ticket.READY]),
    row("02", Type.DELIVERY, [Ticket.READY]),
    row("03", Type.DINE_IN, [Ticket.READY]),
    row("04", Type.TAKEAWAY, [Ticket.READY], { source: Source.WEB }),
    row("05", Type.TAKEAWAY, [Ticket.READY], { branchId: "branch-b" }),
    row("06", Type.TAKEAWAY, [Ticket.READY], { tenantId: "tenant-b" }),
  ], {
    displayTypes: [Type.TAKEAWAY, Type.DELIVERY],
    announceTypes: [Type.TAKEAWAY],
    soundEnabled: true,
  });
  const snapshot = await board();
  assert.equal(snapshot.soundEnabled, false);
  assert.deepEqual(snapshot.ready, [
    { id: "01", number: "#01", announce: true },
    { id: "02", number: "#02", delivery: true, announce: false },
  ]);
});


test("marks delivery beside the same public number in both TV lanes without enabling its voice", async () => {
  const { board } = fixture([
    row("01", Type.DELIVERY, [Ticket.COOKING], { status: Status.PREPARING }),
    row("02", Type.TAKEAWAY, [Ticket.COOKING], { status: Status.PREPARING }),
    row("03", Type.DELIVERY, [Ticket.READY]),
    row("04", Type.TAKEAWAY, [Ticket.READY]),
  ], { displayTypes: [Type.TAKEAWAY, Type.DELIVERY], announceTypes: [Type.TAKEAWAY], soundEnabled: true });
  const snapshot = await board();
  assert.deepEqual(snapshot.preparing, [
    { id: "01", number: "#01", delivery: true },
    { id: "02", number: "#02" },
  ]);
  assert.deepEqual(snapshot.ready, [
    { id: "03", number: "#03", delivery: true, announce: false },
    { id: "04", number: "#04", announce: true },
  ]);
});
