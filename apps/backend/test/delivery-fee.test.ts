import assert from "node:assert/strict";
import test from "node:test";
import {
  CUSTOMER_CHECKOUT_SETTING_KEYS,
  PUBLIC_SETTING_KEYS,
  describeSettingRule,
  parseCsvSetting,
  parseIntSetting,
  parseDeliveryTiers,
  validateSettingValue,
} from "../src/modules/settings/setting-rules";

/*
 * Yetkazish narxi PUL. Reestrdagi qoida buzilsa, admin panel noto'g'ri
 * qiymatni qabul qilib, mijozdan xato summa olinardi — shuning uchun
 * chegaralar test bilan qulflangan.
 */

test("yetkazish narxi butun son va chegaralangan", () => {
  const rule = describeSettingRule("customer_delivery_fee");
  assert.equal(rule.kind, "int");
  assert.equal(rule.kind === "int" && rule.min, 0);
  /*
   * Yuqori chegara sozlama emas, XATODAN himoya: nol ortiqcha yozilsa
   * (200 000 o'rniga 2 000 000) admin panel darhol rad etadi.
   */
  assert.equal(rule.kind === "int" && rule.max, 1_000_000);
});

test("manfiy narx rad etiladi", () => {
  // Manfiy narx mijozga pul qaytarish degani bo'lardi.
  assert.throws(() => validateSettingValue("customer_delivery_fee", "-1"));
});

test("chegaradan katta narx rad etiladi", () => {
  assert.throws(() => validateSettingValue("customer_delivery_fee", "1000001"));
});

test("kasr qiymat rad etiladi", () => {
  // Tiyin ishlatilmaydi; kasr kirsa Decimal'ga o'tkazishda yaxlitlanardi.
  assert.throws(() => validateSettingValue("customer_delivery_fee", "20000.5"));
});

test("chegaralar o'zi qabul qilinadi", () => {
  assert.equal(validateSettingValue("customer_delivery_fee", "0"), "0");
  assert.equal(
    validateSettingValue("customer_delivery_fee", "1000000"),
    "1000000",
  );
});

test("buzuq saqlangan qiymat default'ga tushadi, xato bermaydi", () => {
  /*
   * O'qish TOLERANT: bazadagi qator qandaydir yo'l bilan buzilsa, checkout
   * qulamasligi kerak — narx default'ga qaytadi. Yozish esa QAT'IY.
   */
  assert.equal(parseIntSetting("customer_delivery_fee", "salom"), 20_000);
  assert.equal(parseIntSetting("customer_delivery_fee", undefined), 20_000);
  assert.equal(parseIntSetting("customer_delivery_fee", "-5"), 20_000);
});

test("narx mijozga ochiq kalitlar ro'yxatida", () => {
  /*
   * Mijoz yetkazish narxini checkout'ga o'tishdan OLDIN ko'rishi kerak.
   * Yashirin narx — oxirgi qadamda tashlab ketishning asosiy sababi.
   */
  assert.ok(
    (PUBLIC_SETTING_KEYS as readonly string[]).includes(
      "customer_delivery_fee",
    ),
  );
});

test("tekin zona radiusi sozlamada va chegaralangan", () => {
  /*
   * Radius KODDA emas, sozlamada: bu marketing qarori va aksiya
   * paytida deploysiz o'zgarishi kerak.
   */
  const rule = describeSettingRule("customer_free_delivery_radius_meters");
  assert.equal(rule.kind, "int");
  assert.equal(rule.kind === "int" && rule.min, 0, "0 — tekin zona yo'q");
  assert.equal(rule.kind === "int" && rule.max, 50_000);
});

test("radius uchun manfiy qiymat rad etiladi", () => {
  assert.throws(() =>
    validateSettingValue("customer_free_delivery_radius_meters", "-1"),
  );
});

test("cashier supports manual Click/Pay me while customer checkout stays cash-only", () => {
  assert.equal(
    validateSettingValue("cashier_payment_methods", "cash, CASH"),
    "CASH",
  );
  assert.equal(validateSettingValue("cashier_payment_methods", "CASH,CARD"), "CASH,CARD");
  assert.equal(
    validateSettingValue("cashier_payment_methods", "CASH,CLICK,PAYME"),
    "CASH,CLICK,PAYME",
  );
  assert.equal(
    validateSettingValue("cashier_payment_methods", "CASH,FAMILIAR"),
    "CASH,FAMILIAR",
  );
  assert.throws(() => validateSettingValue("customer_payment_methods", "CASH,FAMILIAR"));
  assert.throws(() => validateSettingValue("customer_payment_methods", "CASH,CARD"));
  assert.throws(() =>
    validateSettingValue("customer_payment_methods", "CASH,CLICK"),
  );
  assert.deepEqual(parseCsvSetting("customer_payment_methods", "CASH,CLICK"), [
    "CASH",
  ]);
});

test("corrupt stored cashier payment allowlist fails closed instead of enabling cash", () => {
  assert.deepEqual(
    parseCsvSetting("cashier_payment_methods", undefined),
    ["CASH", "CARD"],
  );
  assert.deepEqual(parseCsvSetting("cashier_payment_methods", ""), []);
  assert.deepEqual(
    parseCsvSetting("cashier_payment_methods", "CASH,CARD,CLICK"),
    ["CASH", "CARD", "CLICK"],
  );
  assert.deepEqual(
    parseCsvSetting("cashier_payment_methods", "UNKNOWN"),
    [],
  );
  assert.throws(() =>
    validateSettingValue("cashier_payment_methods", ""),
  );
});

test("buzuq radius default'ga tushadi", () => {
  assert.equal(
    parseIntSetting("customer_free_delivery_radius_meters", "salom"),
    1_000,
  );
});

test("tekin zona radiusi mijoz checkout'iga ta'sir qiluvchi sozlama", () => {
  assert.ok(
    (CUSTOMER_CHECKOUT_SETTING_KEYS as readonly string[]).includes(
      "customer_free_delivery_radius_meters",
    ),
  );
  assert.ok(
    !(PUBLIC_SETTING_KEYS as readonly string[]).includes(
      "customer_free_delivery_radius_meters",
    ),
    "radius server ichida qoladi, ammo UI tasdiqlash talab qiladi",
  );
});

test("online delivery tiers validate inclusive upper radii and nonnegative fees", () => {
  const fees = [{ maxKm: 1, fee: 0 }, { maxKm: 2.25, fee: 7000 }, { maxKm: 6, fee: 15000 }];
  assert.deepEqual(parseDeliveryTiers(JSON.stringify(fees)), fees);
  assert.equal(validateSettingValue("customer_delivery_tiers", JSON.stringify(fees)), JSON.stringify(fees));
  assert.deepEqual(parseDeliveryTiers(undefined), []);
  for (const bad of [
    [{ maxKm: 0, fee: 0 }],
    [{ maxKm: 1.0001, fee: 0 }],
    [{ maxKm: 1, fee: -1 }],
    [{ maxKm: 2, fee: 0 }, { maxKm: 1, fee: 4000 }],
    [{ maxKm: 1, fee: 0 }, { maxKm: 1, fee: 5000 }],
    [{ maxKm: 1, fee: 9.2 }],
    [{ maxKm: 101, fee: 0 }],
  ]) assert.throws(() => parseDeliveryTiers(JSON.stringify(bad)));
});
