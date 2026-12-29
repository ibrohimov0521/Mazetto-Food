import assert from "node:assert/strict";
import test from "node:test";
import {optimisticCartChange} from "../app/telegram/optimistic-cart-change.mjs";
test("optimistic changes update exact known total, preserve other rows, and leave confirmed snapshot untouched",()=>{
 const old={total:"62500",items:[{id:"a",quantity:2,lineTotal:"50000",modifiers:[{name:"extra"}]},{id:"b",quantity:1,lineTotal:"12500"}]};
 assert.deepEqual(optimisticCartChange(old,"a","inc"),{...old,total:"87500",items:[{...old.items[0],quantity:3,lineTotal:"75000"},old.items[1]]});
 assert.deepEqual(optimisticCartChange(old,"a","remove"),{...old,total:"12500",items:[old.items[1]]});
 assert.equal(old.items[0].quantity,2);
 assert.equal(optimisticCartChange({total:"123",items:[{id:"a",quantity:99,lineTotal:"123"}]},"a","inc"),null);
 assert.equal(optimisticCartChange({total:"1.23",items:[{id:"a",quantity:2,lineTotal:"1.23"}]},"a","inc"),null);
});
