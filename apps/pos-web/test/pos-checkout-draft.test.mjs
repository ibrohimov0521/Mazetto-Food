import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPosCheckoutPayloadSignature,
  parsePosCheckoutDraft,
  resolvePosCashReceived,
  restorePosCashEntry,
  serializePosCheckoutDraft,
} from "../lib/pos-checkout-draft.mjs";

const line = {
  key: "line-1",
  productId: "product-1",
  variantId: "variant-1",
  modifierIds: ["modifier-1"],
  quantity: 2,
};

test("checkout draft round-trips the exact retry key and tender context", () => {
  const draft = {
    lines: [line],
    checkoutAttempt: {
      key: "stable-key",
      payloadSignature: "payload-signature",
    },
    orderType: "DINE_IN",
    payLater: true,
    tableId: "table-3",
    paymentCode: "CASH",
    cashReceived: "50000",
  };
  assert.deepEqual(
    parsePosCheckoutDraft(serializePosCheckoutDraft(draft)),
    draft,
  );
});

test("modifier quantities round-trip and reject invalid values", () => {
  const modifierLine = {
    ...line,
    modifierQuantities: { "modifier-1": 3 },
  };
  const draft = {
    lines: [modifierLine],
    checkoutAttempt: null,
    orderType: "TAKEAWAY",
    payLater: false,
    tableId: "",
    paymentCode: "CASH",
    cashReceived: "",
  };
  assert.deepEqual(
    parsePosCheckoutDraft(serializePosCheckoutDraft(draft)),
    draft,
  );
  assert.equal(
    parsePosCheckoutDraft(
      JSON.stringify({
        version: 1,
        lines: [{ ...modifierLine, modifierQuantities: { "modifier-1": 0 } }],
      }),
    ),
    null,
  );
});
test("checkout signature includes modifier quantity and ignores modifier ordering", () => {
  const base = {
    orderType: "TAKEAWAY",
    deferPayment: false,
    tableId: null,
    paymentCode: "CASH",
    cashReceived: 20000,
    total: 17000,
    items: [
      {
        productId: "product-1",
        variantId: null,
        quantity: 1,
        modifiers: [
          { modifierId: "modifier-a", quantity: 2 },
          { modifierId: "modifier-b", quantity: 1 },
        ],
      },
    ],
  };
  const signature = buildPosCheckoutPayloadSignature(base);
  const reordered = structuredClone(base);
  reordered.items[0].modifiers.reverse();
  assert.equal(buildPosCheckoutPayloadSignature(reordered), signature);
  const changedQuantity = structuredClone(base);
  changedQuantity.items[0].modifiers[0].quantity = 3;
  assert.notEqual(buildPosCheckoutPayloadSignature(changedQuantity), signature);
});

test("legacy line-array drafts still restore with safe defaults", () => {
  assert.deepEqual(parsePosCheckoutDraft(JSON.stringify([line])), {
    lines: [line],
    checkoutAttempt: null,
    orderType: "TAKEAWAY",
    payLater: false,
    tableId: "",
    paymentCode: "CASH",
    cashReceived: "",
  });
});

test("older object drafts default to prepaid without changing their retry key", () => {
  const restored = parsePosCheckoutDraft(
    JSON.stringify({
      version: 1,
      lines: [line],
      checkoutAttempt: { key: "old-key", payloadSignature: "old-signature" },
      orderType: "DINE_IN",
    }),
  );
  assert.equal(restored?.payLater, false);
  assert.equal(restored?.checkoutAttempt?.key, "old-key");
});

test("invalid or malformed drafts are rejected without throwing", () => {
  assert.equal(parsePosCheckoutDraft("{"), null);
  assert.equal(
    parsePosCheckoutDraft(
      JSON.stringify({ version: 1, lines: [{ ...line, quantity: 0 }] }),
    ),
    null,
  );
});

test("cash defaults to the current total but preserves a same-total cash entry", () => {
  assert.equal(resolvePosCashReceived(40_000, { value: "22000", total: 20_000 }), "40000");
  assert.equal(resolvePosCashReceived(20_000, { value: "22000", total: 20_000 }), "22000");
  assert.equal(resolvePosCashReceived(20_000, { value: "", total: 20_000 }), "");
  assert.deepEqual(restorePosCashEntry({
    cashReceived: "22000",
    checkoutAttempt: { key: "retry", payloadSignature: '{"total":20000}' },
  }), { value: "22000", total: 20_000 });
  assert.equal(restorePosCashEntry({ cashReceived: "22000", checkoutAttempt: null }), null);
});

test("unit price overrides round-trip and are bound to the retry signature", () => {
  const original = { productId: "p", quantity: 1, modifiers: [] };
  const input = {
    orderType: "TAKEAWAY", deferPayment: false, tableId: null, paymentCode: "CASH",
    cashReceived: 40000, total: 40000, items: [original, original],
  };
  assert.notEqual(
    buildPosCheckoutPayloadSignature({ ...input, items: [{ ...original, unitPriceOverride: 12000 }, { ...original, unitPriceOverride: 28000 }] }),
    buildPosCheckoutPayloadSignature({ ...input, items: [{ ...original, unitPriceOverride: 13000 }, { ...original, unitPriceOverride: 27000 }] }),
  );
  for (const price of [0, 12000, 999_999_999]) {
    const data = { version: 1, lines: [{ ...line, unitPriceOverride: price }] };
    assert.equal(parsePosCheckoutDraft(JSON.stringify(data))?.lines[0].unitPriceOverride, price);
  }
  for (const price of [-1, 1.2, 1_000_000_000, "20000"]) {
    assert.equal(parsePosCheckoutDraft(JSON.stringify({ version: 1, lines: [{ ...line, unitPriceOverride: price }] })), null);
  }
});


test("delivery drafts preserve the manually entered fee and accept legacy drafts", () => {
  const draft = {
    lines: [line], checkoutAttempt: null, orderType: "DELIVERY", payLater: false,
    tableId: "", paymentCode: "CASH", cashReceived: "",
    delivery: { name: "", phone: "+998901234567", address: "QA Street", fee: "12500" },
  };
  assert.deepEqual(parsePosCheckoutDraft(serializePosCheckoutDraft(draft))?.delivery, draft.delivery);
  for (const fee of ["0", ""]) {
    assert.equal(parsePosCheckoutDraft(serializePosCheckoutDraft({
      ...draft, delivery: { ...draft.delivery, fee },
    }))?.delivery?.fee, fee);
  }
  const legacy = { name: draft.delivery.name, phone: draft.delivery.phone, address: draft.delivery.address };
  assert.deepEqual(parsePosCheckoutDraft(serializePosCheckoutDraft({ ...draft, delivery: legacy }))?.delivery, legacy);
});
