import assert from "node:assert/strict";
import test from "node:test";
import { CustomersService } from "../src/modules/customers/customers.service";
import { CustomerPublicController } from "../src/modules/customers/customers.controller";
import { tenantVisibleCategoryWhere, tenantVisibleProductWhere } from "../src/modules/customers/customer-catalog-visibility";

test("favorite reads and idempotent writes scope both sides to the authenticated tenant", async()=>{
  const records = new Set<string>();
  type FixtureArgs = { where?: Record<string,unknown>; select?: unknown; data?: {customerId:string;productId:string}[]; skipDuplicates?: boolean };
  const calls: {operation:string;args:FixtureArgs}[]=[];
  const prisma = {
    customer:{async findFirst(args:FixtureArgs){calls.push({operation:"customer",args});return args.where?.id==="mine"&&args.where?.tenantId==="a"?{id:"mine"}:null}},
    product:{async findFirst(args:FixtureArgs){calls.push({operation:"product",args});return args.where?.id==="visible"&&args.where?.tenantId==="a"?{id:"visible"}:null}},
    customerFavorite:{
      async findMany(args:FixtureArgs){calls.push({operation:"list",args});return [...records].filter(x=>x.startsWith("mine:")).map(x=>({productId:x.split(":")[1]}))},
      async createMany(args:FixtureArgs){calls.push({operation:"put",args});for(const item of args.data??[])records.add(item.customerId+":"+item.productId);return {count:1}},
      async deleteMany(args:FixtureArgs){calls.push({operation:"delete",args});records.delete(args.where?.customerId+":"+args.where?.productId);return {count:1}},
    },
  };
  const service = new CustomersService(prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  const controller=new CustomerPublicController(service, {} as never, {} as never, {} as never);
  const actor={id:"mine",tenantId:"a",phone:"fixture",sessionId:"fixture",tokenUse:"customer_access" as const};
  records.add("another:visible");
  await Promise.all([controller.saveFavorite(actor,"visible"), controller.saveFavorite(actor,"visible")]);
  assert.deepEqual(await controller.listFavorites(actor), {productIds:["visible"]});
  assert.equal(records.size,2);
  const owned={tenantId:"a",OR:[{branchId:null},{branch:{tenantId:"a"}}]};
  const scope={...owned,isAvailable:true,AND:[tenantVisibleProductWhere()],category:{...owned,isActive:true,AND:[tenantVisibleCategoryWhere()]}};
  assert.deepEqual(calls.find(x=>x.operation==="customer")?.args,{where:{id:"mine",tenantId:"a"},select:{id:true}});
  assert.deepEqual(calls.find(x=>x.operation==="product")?.args,{where:{id:"visible",...scope},select:{id:true}});
  assert.deepEqual(calls.find(x=>x.operation==="list")?.args.where,{customerId:"mine",customer:{tenantId:"a"},product:scope});
  assert.equal(calls.find(x=>x.operation==="put")?.args.skipDuplicates,true);
  await assert.rejects(controller.saveFavorite(actor,"hidden"));
  await assert.rejects(controller.saveFavorite({...actor,tenantId:"b"},"visible"));
  await assert.rejects(controller.saveFavorite({...actor,id:"other"},"visible"));
  assert.equal(calls.filter(x=>x.operation==="put").length,2);
  await controller.removeFavorite(actor,"visible");await controller.removeFavorite(actor,"visible");
  assert.deepEqual(calls.find(x=>x.operation==="delete")?.args,{where:{customerId:"mine",productId:"visible",customer:{tenantId:"a"},product:{tenantId:"a"}}});
  assert.deepEqual([...records],["another:visible"]);
});
