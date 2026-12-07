import assert from "node:assert/strict";
import test from "node:test";
import { mutationOutcomeUnknown, reconcileMutation } from "../lib/reconcile-mutation.mjs";

test("lost mutation response is reconciled by one replay with the same intent", async () => {
  const intents = [];
  let checked = 0;
  const result = await reconcileMutation(async () => {
    intents.push("same-key:same-body");
    if (intents.length === 1) throw new TypeError("response lost");
    return "confirmed";
  }, (error) => error instanceof TypeError, () => checked++);
  assert.equal(result, "confirmed");
  assert.deepEqual(intents, ["same-key:same-body", "same-key:same-body"]);
  assert.equal(checked, 1);
});

test("business rejection is not retried and lost replies get at most one replay", async () => {
  const rejection = new Error("version conflict");
  let requests = 0;
  await assert.rejects(reconcileMutation(async () => {
    requests++;
    throw rejection;
  }, () => false, () => assert.fail("must not reconcile")), rejection);
  assert.equal(requests, 1);
  requests = 0;
  await assert.rejects(reconcileMutation(async () => {
    requests++;
    throw new TypeError("offline");
  }, () => true, () => {}), TypeError);
  assert.equal(requests, 2);
});

test("only transport errors and indeterminate API responses are recoverable", () => {
  const apiError = (status) => Object.assign(new Error("API"), { name: "ApiRequestError", status });
  assert.equal(mutationOutcomeUnknown(apiError(503)), true);
  assert.equal(mutationOutcomeUnknown(apiError(200)), true);
  assert.equal(mutationOutcomeUnknown(apiError(409)), false);
  assert.equal(mutationOutcomeUnknown(apiError(403)), false);
  assert.equal(mutationOutcomeUnknown(Object.assign(new Error(), { name: "TimeoutError" })), true);
  assert.equal(mutationOutcomeUnknown(Object.assign(new Error(), { name: "SessionExpiredError" })), false);
});
