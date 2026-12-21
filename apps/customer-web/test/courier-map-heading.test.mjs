import assert from "node:assert/strict";
import test from "node:test";
import {customerRouteHeading} from "../lib/courier-map-heading.mjs";

test("customer heading follows the authorized road starting near the courier",()=>{
  const origin={latitude:41.23,longitude:69.21};
  assert.equal(customerRouteHeading(origin,[[41.23,69.21],[41.23,69.215]]),90);
  assert.equal(customerRouteHeading(origin,[[41.23,69.21],[41.235,69.21]]),0);
  assert.equal(customerRouteHeading(origin,[[41.23,69.21],[41.23,69.21]]),null);
  assert.equal(customerRouteHeading(origin,[[41.29,69.26],[41.30,69.27]]),null);
  assert.equal(customerRouteHeading(null,[[41.23,69.21],[41.24,69.22]]),null);
  assert.equal(customerRouteHeading(origin,undefined),null);
});
