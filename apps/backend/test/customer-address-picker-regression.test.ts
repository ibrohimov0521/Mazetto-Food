import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pickerSource = readFileSync(
  join(__dirname, "../../customer-web/components/delivery-address-picker.tsx"),
  "utf8",
);

test("manzil validatsiyasi umumiy xato fokusini va satr bilan bog‘lanishni ishlatadi", () => {
  assert.match(pickerSource, /data-form-error-scope/);
  assert.match(pickerSource, /data-form-error-trigger/);
  assert.match(pickerSource, /id="delivery-house-error"/);
  assert.match(pickerSource, /aria-invalid=\{invalidField === "house"\}/);
  assert.match(pickerSource, /invalidField === "house" \? "delivery-house-error"/);
  const runtime = readFileSync(
    join(__dirname, "../../customer-web/components/form-error-scroll.tsx"),
    "utf8",
  );
  assert.match(runtime, /installFormErrorScroll/);
});

test("xaritadan topilgan uy raqami qo'lda yozilgan qiymatni bosib ketmaydi", () => {
  assert.match(pickerSource, /houseNumber\?: string/);
  assert.match(pickerSource, /const houseWasEdited/);
  assert.match(pickerSource, /houseNumber && !houseWasEdited/);
  assert.match(pickerSource, /autoFilledHouse\.current = null/);
});
