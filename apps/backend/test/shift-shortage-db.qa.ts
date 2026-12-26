import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../src/prisma/prisma.service";
import { getShiftShortage, resolveShiftShortage, type ShortageInput } from "../src/modules/shifts/shift-shortage-resolution";
import { ShiftsService } from "../src/modules/shifts/shifts.service";
import { PERMISSIONS } from "../src/common/auth/permissions";
import { calculateCashBalance } from "../src/modules/cash-register/cash-balance";
import { readLiveShiftPaymentTotals } from "../src/modules/shifts/shift-payment-report";
import { Prisma } from "@prisma/client";

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/shortage_qa");
  assert.equal(process.env.MAZETTO_ISOLATED_QA, "1");
  const prisma = new PrismaService();
  await prisma.$connect();
  try {
    const tenant = await prisma.restaurantTenant.findFirstOrThrow({where: {status: "ACTIVE"}});
    const suffix = randomUUID().slice(0, 8);
    const branch = await prisma.branch.create({data:{tenantId:tenant.id,code:"qa-shortage-"+suffix,name:"QA shortage"}});
    const otherBranch = await prisma.branch.create({data:{tenantId:tenant.id,code:"qa-other-"+suffix,name:"QA other"}});
    const actorUser = await prisma.user.create({data:{displayName:"QA administrator"}});
    const employees = await Promise.all([
      prisma.employee.create({data:{branchId:branch.id,employeeCode:"QA-1",firstName:"QA source"}}),
      prisma.employee.create({data:{branchId:branch.id,employeeCode:"QA-2",firstName:"QA cashier"}}),
      prisma.employee.create({data:{branchId:otherBranch.id,employeeCode:"QA-3",firstName:"QA other"}}),
    ]);
    const [sourceEmp,receiverEmp,otherEmp] = employees;
    const createClosed = (number: number) => prisma.shift.create({data:{branchId:branch.id,employeeId:sourceEmp!.id,shiftNumber:number,status:"CLOSED",closedAt:new Date(),expectedCash:100000,closingBalance:50000,cashDifference:-50000,salesTotal:90000}});
    const source = await createClosed(1);
    const receiver = await prisma.shift.create({data:{branchId:branch.id,employeeId:receiverEmp!.id,shiftNumber:2,openingBalance:100000}});
    const other = await prisma.shift.create({data:{branchId:otherBranch.id,employeeId:otherEmp!.id,shiftNumber:1,openingBalance:100000}});
    const user = {id:actorUser.id,tenantId:tenant.id,membershipId:"qa-only",isGlobalScope:true,roles:["SUPER_ADMIN"],permissions:Object.values(PERMISSIONS)};
    const input = (amount: string, overrides: Partial<ShortageInput> = {}): ShortageInput => ({kind:"CASH_RECEIVED",amount,reason:"QA actual cash",receivingShiftId:receiver.id,confirmCashReceived:true,requestKey:randomUUID(),...overrides});
    const first = input("20000");
    const result = await resolveShiftShortage(prisma,user,source.id,first);
    assert.equal(result.remaining.toNumber(),30000);
    assert.equal(result.cash.toNumber(),20000);
    const replay = await resolveShiftShortage(prisma,user,source.id,first);
    assert.equal(replay.history.length,1);
    await assert.rejects(resolveShiftShortage(prisma,user,source.id,{...first,amount:"1000"}));
    await assert.rejects(resolveShiftShortage(prisma,user,source.id,input("30001")));
    await assert.rejects(resolveShiftShortage(prisma,user,source.id,input("1000",{receivingShiftId:other.id})));
    await assert.rejects(resolveShiftShortage(prisma,{...user,employeeId:sourceEmp!.id},source.id,input("1000")));
    await assert.rejects(resolveShiftShortage(prisma,{...user,permissions:["SHIFT_VIEW_BRANCH"]},source.id,input("1000")));
    await assert.rejects(resolveShiftShortage(prisma,user,receiver.id,input("1000")));
    const adjusted = await resolveShiftShortage(prisma,user,source.id,{kind:"ACCOUNTING_ERROR",amount:"15000",reason:"QA documented reconciliation",requestKey:randomUUID()});
    assert.equal(adjusted.remaining.toNumber(),15000);
    const two = await Promise.allSettled([resolveShiftShortage(prisma,user,source.id,input("10000")),resolveShiftShortage(prisma,user,source.id,input("10000"))]);
    assert.equal(two.filter(row=>row.status==="fulfilled").length,1);
    const final = await getShiftShortage(prisma,user,source.id);
    assert.equal(final.remaining.toNumber(),5000);
    assert.equal(final.history.length,3);
    const cash = await prisma.cashTransaction.findMany({where:{shiftId:receiver.id}});
    assert.equal(cash.length,2);
    assert.equal(calculateCashBalance(receiver.openingBalance,cash).toNumber(),130000);
    assert.equal((await readLiveShiftPaymentTotals(prisma,receiver)).salesTotal.toNumber(),0);
    assert.equal(await prisma.revenueRecord.count({where:{shiftId:receiver.id}}),0);
    const old = await prisma.shift.findUniqueOrThrow({where:{id:source.id}});
    assert.equal(old.cashDifference!.toNumber(),-50000);
    assert.equal(old.closingBalance!.toNumber(),50000);
    assert.equal(old.salesTotal.toNumber(),90000);
    assert.equal(old.updatedAt.toISOString(),source.updatedAt.toISOString());
    const svc = new ShiftsService(prisma);
    const closed = await svc.closeShift(receiver.id,{closingBalance:130000},{...user,employeeId:receiverEmp!.id});
    assert.equal(new Prisma.Decimal(closed.cashDifference!).toNumber(),0);
    assert.equal(closed.incomeTotal.toNumber(),30000);
    assert.equal(closed.salesTotal.toNumber(),0);
    await assert.rejects(resolveShiftShortage(prisma,user,source.id,input("1000")));
    const records = await prisma.shiftShortageResolution.findMany({where:{sourceShiftId:source.id}});
    assert.equal(records.length,3);
    console.log("Shift shortage isolated DB: partial cash, idempotency, accounting-only, concurrent cap, permissions, tenant/branch, closed receiver, frozen origin and receiving shift close passed.");
  } finally { await prisma.onModuleDestroy(); }
}
void main().catch(error=>{ console.error(error);process.exitCode=1;});
