import assert from "node:assert/strict";
import test from "node:test";
import { productDraftSnapshot } from "../components/admin/product-draft-state.mjs";

const form = {
  name: "Burger", description: "Mazali", image: "/test.png", categoryId: "a", miniCategoryId: "",
  preparationTime: "10", isActive: true, isRecommended: false, sortOrder: "0", isCombo: false, printerRouting: "KITCHEN",
};
const variants = [{ id: "one", name: "Asosiy", sellingPrice: "1200", costPrice: null, isDefault: true }];
const rules = { salt: { isRequired: true, minSelect: "1", maxSelect: "2" } };

test("product draft ignores number formatting, surrounding whitespace and server-only fields", () => {
  const baseline = productDraftSnapshot(form, variants, ["salt"], rules, []);
  assert.equal(productDraftSnapshot({ ...form, name: " Burger ", sortOrder: "00" },
    [{ ...variants[0], sellingPrice: "1200.00", costPrice: "", sortOrder: 10 }], ["salt"], rules, []), baseline);
});

test("draft reflects edits and returning to baseline across details, prices, options and visibility", () => {
  const baseline = productDraftSnapshot(form, variants, ["salt"], rules, []);
  assert.notEqual(productDraftSnapshot({ ...form, isRecommended: true }, variants, ["salt"], rules, []), baseline);
  assert.notEqual(productDraftSnapshot({ ...form, image: "/other.png" }, variants, ["salt"], rules, []), baseline);
  assert.notEqual(productDraftSnapshot(form, [{ ...variants[0], sellingPrice: "1300" }], ["salt"], rules, []), baseline);
  assert.notEqual(productDraftSnapshot(form, variants, ["salt"], { salt: { ...rules.salt, minSelect: "2" } }, []), baseline);
  assert.equal(productDraftSnapshot(form, variants, ["salt"], { ...rules, tombstone: rules.salt }, []), baseline);
});

test("changing ordered modifiers and set quantities counts as a real edit", () => {
  assert.notEqual(productDraftSnapshot(form, variants, ["salt", "sauce"], rules, []),
    productDraftSnapshot(form, variants, ["sauce", "salt"], rules, []));
  const item = { componentCode: "aa", componentName: "Name", quantity: "1" };
  assert.notEqual(productDraftSnapshot({ ...form, isCombo: true }, variants, [], {}, [item]),
    productDraftSnapshot({ ...form, isCombo: true }, variants, [], {}, [{ ...item, quantity: "2" }]));
});

test("changing only an explicit set component variant makes the editor dirty", () => {
  const item = { componentCode: "PEPSI", componentName: "Pepsi", componentProductId: "pepsi", quantity: "1" };
  const combo = { ...form, isCombo: true };
  assert.notEqual(productDraftSnapshot(combo, variants, [], {}, [{ ...item, componentVariantId: "025" }]),
    productDraftSnapshot(combo, variants, [], {}, [{ ...item, componentVariantId: "050" }]));
});
