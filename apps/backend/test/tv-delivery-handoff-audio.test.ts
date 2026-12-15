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
  const preparingQueries: Prisma.OrderFindManyArgs[] = [];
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
        preparingQueries.push(query);
        const lane = rows.filter((r) => r.tenantId === "tenant-a" && r.branchId === "branch-a" &&
          r.status === Status.PREPARING && r.source === Source.POS && settings.displayTypes.includes(r.type));
        const ordering = query.orderBy as Prisma.OrderOrderByWithRelationInput[];
        if (ordering[0]?.createdAt === "desc") lane.reverse();
        return lane.slice(0, query.take);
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
    preparingQueries,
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

test("TV maps an offline POS number to its short spoken label without changing wire identity", async () => {
  const offlineOne = "51-DC" + "A".repeat(24);
  const offlineTwo = "51-DC" + "B".repeat(24);
  const rows = [
    row("prep-offline", Type.DELIVERY, [Ticket.COOKING], { displayOrderNumber: offlineOne, status: Status.PREPARING }),
    row("ready-offline-1", Type.TAKEAWAY, [Ticket.READY], { displayOrderNumber: offlineOne }),
    row("ready-offline-2", Type.TAKEAWAY, [Ticket.READY], { displayOrderNumber: "", orderNumber: offlineTwo }),
    row("ready-public", Type.TAKEAWAY, [Ticket.READY], { displayOrderNumber: "51-ONLINE" }),
  ];
  const { board } = fixture(rows);
  const snapshot = await board();
  assert.deepEqual(snapshot.preparing, [{ id: "prep-offline", number: "51", delivery: true }]);
  assert.deepEqual(snapshot.ready, [
    { id: "ready-offline-1", number: "51", announce: true },
    { id: "ready-offline-2", number: "51", announce: true },
    { id: "ready-public", number: "51-ONLINE", announce: true },
  ]);
  assert.equal(rows[0]?.displayOrderNumber, offlineOne);
  assert.equal(rows[2]?.orderNumber, offlineTwo);
});

test("below capacity the TV uses only the regular preparing query", async () => {
  const rows = Array.from({ length: 47 }, (_, i) =>
    row(String(i), Type.DINE_IN, [Ticket.COOKING], { status: Status.PREPARING }));
  const { board, preparingQueries } = fixture(rows);
  assert.equal((await board()).preparing.length, 47);
  assert.equal(preparingQueries.length, 1);
  assert.deepEqual(preparingQueries[0]?.orderBy, [{ createdAt: "asc" }, { id: "asc" }]);
});

test("a full TV queue keeps the oldest 47 plus the newest within the same scope", async () => {
  const rows = Array.from({ length: 48 }, (_, i) =>
    row(String(i), Type.DINE_IN, [Ticket.COOKING], { status: Status.PREPARING }));
  const { board, preparingQueries } = fixture(rows);
  const exact = (await board()).preparing;
  assert.equal(exact.length, 48);
  assert.equal(exact.at(-1)?.id, "47");
  assert.equal(new Set(exact.map(({ id }) => id)).size, 48);

  rows.push(
    row("48", Type.DELIVERY, [Ticket.COOKING], { status: Status.PREPARING }),
    row("other-branch", Type.DELIVERY, [Ticket.COOKING], { status: Status.PREPARING, branchId: "branch-b" }),
  );
  const overflow = (await board()).preparing;
  assert.deepEqual(overflow.slice(0, 47), exact.slice(0, 47));
  assert.deepEqual(overflow.at(-1), { id: "48", number: "#48", delivery: true });
  assert.equal(overflow.length, 48);
  assert.equal(preparingQueries[3]?.take, 1);
  assert.deepEqual(preparingQueries[3]?.where, preparingQueries[2]?.where);
  assert.deepEqual(preparingQueries[3]?.orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
});
