import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeWindowsPaperSettings,
  normalizeWindowsPaperWidth,
  printableReceiptHtml,
  windowsPrintPageSize,
} from "../src/receipt-renderer.js";
import {
  defaultReceiptPrintProfile,
  migrateStoredReceiptPrintProfile,
  normalizeReceiptPrintProfile,
} from "../src/receipt-profile.js";

test("Windows receipt layout honors 58, 80 and A4 printable widths", () => {
  const receipt = { content: { orderNumber: "42" } };
  assert.match(
    printableReceiptHtml(receipt, { paperFormat: "ROLL", paperWidthMm: 58 }),
    /width: 52mm/,
  );
  assert.match(
    printableReceiptHtml(receipt, { paperFormat: "ROLL", paperWidthMm: 80 }),
    /width: 74mm/,
  );
  assert.match(
    printableReceiptHtml(receipt, { paperFormat: "A4", paperWidthMm: 210 }),
    /width: 194mm/,
  );
  assert.deepEqual(
    windowsPrintPageSize({ paperFormat: "ROLL", paperWidthMm: 58 }),
    { usePrinterDefaultPageSize: true },
  );
  assert.deepEqual(
    windowsPrintPageSize({ paperFormat: "ROLL", paperWidthMm: 80 }),
    { usePrinterDefaultPageSize: true },
  );
  assert.deepEqual(
    windowsPrintPageSize({ paperFormat: "A4", paperWidthMm: 210 }),
    { pageSize: "A4" },
  );
  assert.deepEqual(
    windowsPrintPageSize({
      paperFormat: "LABEL",
      paperWidthMm: 90,
      paperHeightMm: 80,
    }),
    { pageSize: { width: 90_000, height: 80_000 } },
  );
});

test("customer receipts and reprints display the short number of an offline terminal order", () => {
  const offlineNumber = "51-DC" + "A1".repeat(12);
  const content = Object.freeze({ displayOrderNumber: offlineNumber, orderNumber: "POS-51", total: "40000.00" });
  for (const paperWidthMm of [58, 72, 80]) {
    const paper = { paperFormat: "ROLL", paperWidthMm };
    for (const documentType of ["RECEIPT", "ORDER_SLIP"]) {
      const html = printableReceiptHtml({ documentType, content }, paper);
      assert.match(html, /<h2>#51<\/h2>/);
      assert.doesNotMatch(html, new RegExp(offlineNumber));
      assert.match(html, /40000[.]00/);
    }
    assert.match(printableReceiptHtml({ content: { orderNumber: offlineNumber } }, paper), /<h2>#51<\/h2>/);
  }
  assert.equal(content.displayOrderNumber, offlineNumber);
  for (const kind of ["KITCHEN", "CANCELLATION", "REFUND"]) {
    assert.ok(printableReceiptHtml({ documentType: kind, content }).includes("<h2>#" + offlineNumber + "</h2>"));
  }
  for (const onlineNumber of ["51", "TG51", "WEB51", "51-D1234", "POS-51"]) {
    assert.ok(printableReceiptHtml({ content: { displayOrderNumber: onlineNumber } }).includes("<h2>#" + onlineNumber + "</h2>"));
  }
});

test("custom Windows driver widths are preserved and invalid widths fall back safely", () => {
  assert.match(
    printableReceiptHtml(
      { content: { orderNumber: "42" } },
      { paperFormat: "ROLL", paperWidthMm: 70 },
    ),
    /width: 64mm/,
  );
  assert.match(
    printableReceiptHtml(
      { content: { orderNumber: "42" } },
      { paperFormat: "ROLL", paperWidthMm: 102 },
    ),
    /width: 96mm/,
  );
  assert.equal(normalizeWindowsPaperWidth(70), 70);
  assert.equal(normalizeWindowsPaperWidth(30), 30);
  assert.equal(normalizeWindowsPaperWidth(300), 300);
  assert.equal(normalizeWindowsPaperWidth(29), 80);
  assert.equal(normalizeWindowsPaperWidth(301), 80);
  assert.equal(normalizeWindowsPaperWidth(58.5), 80);
  assert.equal(normalizeWindowsPaperWidth("80"), 80);
});

test("A4 refund receipts include the reason and negative total", () => {
  const html = printableReceiptHtml(
    {
      documentType: "REFUND:payment-1",
      content: {
        documentType: "REFUND",
        refundReason: "Mijoz so'radi <tekshirish>",
        orderNumber: "42",
        payments: [{ method: "Naqd", amount: "-12 000" }],
        total: "-12 000",
        items: [],
      },
    },
    { paperFormat: "A4", paperWidthMm: 210 },
  );

  assert.match(html, /TO&#039;LOV QAYTARILDI/);
  assert.match(html, /Pulni qaytarish qayd etildi/);
  assert.doesNotMatch(html, /Xaridingiz uchun rahmat/);
  assert.match(html, /Sabab: Mijoz so&#039;radi &lt;tekshirish&gt;/);
  assert.match(html, /Naqd/);
  assert.match(html, /-12 000/);
  assert.doesNotMatch(html, /<tekshirish>/);
});

test("receipt payment codes use the same readable labels as cashier screens", () => {
  const methods = [
    ["CASH", "Naqd pul"],
    ["CARD", "Bank kartasi"],
    ["UZCARD", "Uzcard"],
    ["HUMO", "Humo"],
    ["CLICK", "Click"],
    ["PAYME", "Payme"],
    ["FAMILIAR", "Tanishlarga"],
    ["ONLINE", "Onlayn to'lov"],
  ] as const;
  const html = printableReceiptHtml({
    documentType: "RECEIPT",
    content: {
      documentType: "RECEIPT",
      payments: methods.map(([method]) => ({ method, amount: "1 000" })),
      items: [],
    },
  });

  for (const [code, label] of methods) {
    assert.match(
      html,
      new RegExp(`<span>${label.replace("'", "&#039;")}</span>`),
    );
    assert.doesNotMatch(html, new RegExp(`<span>${code}</span>`));
  }
});

test("unknown payment method labels remain readable", () => {
  const html = printableReceiptHtml({
    content: {
      payments: [{ method: "Terminal xodimi", amount: "1 000" }],
      items: [],
    },
  });

  assert.match(html, /<span>Terminal xodimi<\/span>/);
});

test("label dimensions are explicit and legacy Godex settings remain compatible", () => {
  const settings = normalizeWindowsPaperSettings({
    paperFormat: "LABEL",
    paperWidthMm: 100,
    paperHeightMm: 60,
  });
  assert.deepEqual(settings, {
    paperFormat: "LABEL",
    paperWidthMm: 100,
    paperHeightMm: 60,
  });
  assert.match(
    printableReceiptHtml({ content: { orderNumber: "42" } }, settings),
    /@page\{size:100mm 60mm;margin:0\}/,
  );
  assert.deepEqual(windowsPrintPageSize(settings), {
    pageSize: { width: 100_000, height: 60_000 },
  });
  assert.deepEqual(
    normalizeWindowsPaperSettings({ paperWidthMm: 90 }, "Godex G500"),
    {
      paperFormat: "LABEL",
      paperWidthMm: 90,
      paperHeightMm: 80,
    },
  );
  assert.deepEqual(normalizeWindowsPaperSettings({ paperWidthMm: 210 }), {
    paperFormat: "A4",
    paperWidthMm: 210,
  });
});

test("kitchen tickets keep notes and modifiers without prices or payments", () => {
  const html = printableReceiptHtml({
    documentType: "KITCHEN",
    content: {
      documentType: "KITCHEN",
      displayOrderNumber: "B-104",
      orderType: "Yetkazib berish",
      orderNotes: "Eshik oldida qoldiring",
      items: [
        {
          name: "Katta lavash",
          quantity: "2",
          total: "78 000",
          notes: "Achchiq bo'lsin",
          modifiers: [{ name: "Qo'shimcha pishloq" }],
        },
      ],
      payments: [{ method: "Naqd", amount: "78 000" }],
      total: "78 000",
    },
  });

  assert.match(html, /#B-104/);
  assert.match(html, /Qo&#039;shimcha pishloq/);
  assert.match(html, /Eshik oldida qoldiring/);
  assert.doesNotMatch(html, /78 000/);
  assert.doesNotMatch(html, /Naqd/);
});

test("cancellation receipt visibly includes its reason", () => {
  const html = printableReceiptHtml({
    documentType: "CANCELLATION",
    content: {
      documentType: "CANCELLATION",
      orderNumber: "43",
      cancellationReason: "Xaridor bekor qildi",
      items: [{ name: "Lavash", quantity: "1" }],
    },
  });

  assert.match(html, /BUYURTMA BEKOR QILINDI/);
  assert.match(html, /Sabab: Xaridor bekor qildi/);
});

test("receipt profiles customize title, common text, logo, sizes, and visible fields safely", () => {
  const profile = defaultReceiptPrintProfile();
  profile.documents.RECEIPT.businessName = "Mazetto <Food>";
  profile.documents.RECEIPT.businessNameEnabled = true;
  profile.documents.RECEIPT.logoEnabled = true;
  profile.commonHeaderLines = ["Umumiy <yuqori yozuv>"];
  profile.commonFooterLines = ["Umumiy pastki yozuv"];
  profile.documents.RECEIPT.title = "Chek <nusxa>";
  profile.documents.RECEIPT.fontSizePx = 17;
  profile.documents.RECEIPT.titleSizePx = 25;
  profile.documents.RECEIPT.fields.orderNumber = false;
  profile.documents.RECEIPT.fields.payments = false;

  const html = printableReceiptHtml(
    {
      documentType: "RECEIPT",
      content: {
        documentType: "RECEIPT",
        orderNumber: "SECRET-ORDER",
        payments: [{ method: "Naqd", amount: "10 000" }],
        total: "10 000",
        items: [{ name: "Lavash", quantity: 1, total: "10 000" }],
      },
    },
    { paperFormat: "ROLL", paperWidthMm: 80 },
    profile,
    "data:image/webp;base64,ZmFrZQ==",
  );

  assert.match(html, /Mazetto &lt;Food&gt;/);
  assert.match(html, /Chek &lt;nusxa&gt;/);
  assert.match(html, /Umumiy &lt;yuqori yozuv&gt;/);
  assert.match(html, /Umumiy pastki yozuv/);
  assert.match(html, /font-size: 17px/);
  assert.match(html, /font-size: 25px/);
  assert.match(html, /<img class="logo"/);
  assert.doesNotMatch(html, /SECRET-ORDER|Naqd/);
});

test("receipt title can be hidden and compact density reduces vertical spacing", () => {
  const profile = defaultReceiptPrintProfile();
  profile.documents.RECEIPT.titleEnabled = false;
  profile.documents.RECEIPT.density = "COMPACT";
  const html = printableReceiptHtml(
    {
      documentType: "RECEIPT",
      content: {
        documentType: "RECEIPT",
        orderNumber: "42",
        items: [{ name: "Lavash", quantity: 1 }],
      },
    },
    { paperFormat: "ROLL", paperWidthMm: 80 },
    profile,
  );

  assert.doesNotMatch(html, /MIJOZ CHEKI/);
  assert.match(html, /padding: 0\.8mm 0/);
  assert.match(html, /padding: 2mm 0 1\.5mm/);
});

test("blank customer notes are omitted while meaningful notes are preserved", () => {
  const receipt = (orderNotes: string) =>
    printableReceiptHtml({
      content: { orderNotes, items: [] },
    });

  assert.doesNotMatch(receipt("   \n  "), /Izoh:/);
  assert.match(
    receipt("  Iltimos, achchiq solmang  "),
    /Izoh:<\/b> Iltimos, achchiq solmang/,
  );
});

test("receipt profile can hide the logo and organization name independently of their saved values", () => {
  const profile = defaultReceiptPrintProfile();
  profile.businessName = "MAZETTO FOOD";
  profile.documents.RECEIPT.businessNameEnabled = false;
  profile.documents.RECEIPT.logoEnabled = false;

  const html = printableReceiptHtml(
    { content: { orderNumber: "42" } },
    { paperFormat: "ROLL", paperWidthMm: 80 },
    profile,
    "data:image/png;base64,ZmFrZQ==",
  );

  assert.doesNotMatch(html, /<img class="logo"/);
  assert.doesNotMatch(html, /MAZETTO FOOD/);
});

test("customer receipt branding is off by default and can be enabled again", () => {
  const profile = defaultReceiptPrintProfile();
  assert.equal(profile.documents.RECEIPT.logoEnabled, false);
  assert.equal(profile.documents.RECEIPT.businessNameEnabled, false);
  assert.equal(profile.documents.KITCHEN.logoEnabled, true);
  assert.equal(profile.documents.KITCHEN.businessNameEnabled, true);

  const render = () =>
    printableReceiptHtml(
      { documentType: "RECEIPT", content: { documentType: "RECEIPT" } },
      { paperFormat: "ROLL", paperWidthMm: 80 },
      profile,
      "data:image/png;base64,ZmFrZQ==",
    );
  assert.doesNotMatch(render(), /<img class="logo"|MAZETTO FOOD/);
  profile.documents.RECEIPT.logoEnabled = true;
  profile.documents.RECEIPT.businessNameEnabled = true;
  assert.match(render(), /<img class="logo"/);
  assert.match(render(), /MAZETTO FOOD/);
});

test("legacy default receipt branding migrates once without changing other document kinds", () => {
  const legacy = defaultReceiptPrintProfile() as unknown as Record<
    string,
    unknown
  >;
  delete legacy.schemaVersion;
  const documents = legacy.documents as Record<string, Record<string, unknown>>;
  documents.RECEIPT.logoEnabled = true;
  documents.RECEIPT.businessNameEnabled = true;

  const migrated = migrateStoredReceiptPrintProfile(legacy);
  assert.equal(migrated.schemaVersion, 4);
  assert.equal(migrated.documents.RECEIPT.logoEnabled, false);
  assert.equal(migrated.documents.RECEIPT.businessNameEnabled, false);
  assert.equal(migrated.documents.KITCHEN.logoEnabled, true);
  assert.equal(migrated.documents.KITCHEN.businessNameEnabled, true);
  migrated.documents.RECEIPT.logoEnabled = true;
  migrated.documents.RECEIPT.businessNameEnabled = true;
  assert.equal(
    migrateStoredReceiptPrintProfile(migrated).documents.RECEIPT.logoEnabled,
    true,
  );
  assert.equal(
    migrateStoredReceiptPrintProfile(migrated).documents.RECEIPT
      .businessNameEnabled,
    true,
  );
});

test("versioned default customer branding migrates once", () => {
  for (const schemaVersion of [2, 3]) {
    const value = {
      schemaVersion,
      businessName: "MAZETTO FOOD",
      documents: {
        RECEIPT: {
          businessName: "MAZETTO FOOD",
          logoEnabled: true,
          businessNameEnabled: true,
        },
      },
    };
    const migrated = migrateStoredReceiptPrintProfile(value);
    assert.equal(migrated.schemaVersion, 4);
    assert.equal(migrated.documents.RECEIPT.logoEnabled, false);
    assert.equal(migrated.documents.RECEIPT.businessNameEnabled, false);
    migrated.documents.RECEIPT.logoEnabled = true;
    migrated.documents.RECEIPT.businessNameEnabled = true;
    assert.equal(
      migrateStoredReceiptPrintProfile(migrated).documents.RECEIPT.logoEnabled,
      true,
    );
  }
});

test("legacy custom branding and explicit hide choices are preserved", () => {
  const customName = migrateStoredReceiptPrintProfile({
    businessName: "MAZETTO SERGELI",
    documents: {
      RECEIPT: {
        businessName: "MAZETTO SERGELI",
        logoEnabled: true,
        businessNameEnabled: true,
      },
    },
  });
  const hiddenLogo = migrateStoredReceiptPrintProfile({
    businessName: "MAZETTO FOOD",
    documents: { RECEIPT: { logoEnabled: false, businessNameEnabled: true } },
  });

  assert.equal(customName.documents.RECEIPT.logoEnabled, true);
  assert.equal(customName.documents.RECEIPT.businessNameEnabled, true);
  assert.equal(hiddenLogo.documents.RECEIPT.logoEnabled, false);
  assert.equal(hiddenLogo.documents.RECEIPT.businessNameEnabled, true);
});

test("receipt branding is independent for each document kind", () => {
  const profile = defaultReceiptPrintProfile();
  profile.documents.RECEIPT.logoEnabled = false;
  profile.documents.RECEIPT.businessNameEnabled = false;
  profile.documents.CANCELLATION.logoEnabled = false;
  profile.documents.REFUND.businessNameEnabled = false;
  profile.documents.KITCHEN.businessName = "Oshxona <nomi>";
  const logo = "data:image/png;base64,ZmFrZQ==";
  const render = (documentType: string) =>
    printableReceiptHtml(
      {
        documentType,
        content: { documentType, dateTime: "09.10.2026 14:20 Toshkent vaqti" },
      },
      { paperFormat: "ROLL", paperWidthMm: 80 },
      profile,
      logo,
    );

  assert.doesNotMatch(
    render("RECEIPT"),
    /<img class="logo"|MAZETTO FOOD|Toshkent vaqti/,
  );
  assert.match(render("KITCHEN"), /<img class="logo"/);
  assert.match(render("KITCHEN"), /<div class="business-name">/);
  assert.match(render("KITCHEN"), /Oshxona &lt;nomi&gt;/);
  assert.doesNotMatch(render("CANCELLATION"), /<img class="logo"/);
  assert.match(render("CANCELLATION"), /<div class="business-name">/);
  assert.match(render("REFUND"), /<img class="logo"/);
  assert.doesNotMatch(render("REFUND"), /<div class="business-name">/);
  assert.match(render("RECEIPT"), /09.10.2026 14:20/);
});

test("receipt profile normalization bounds text, lines and sizes while preserving defaults", () => {
  const normalized = normalizeReceiptPrintProfile({
    businessNameEnabled: false,
    logoEnabled: false,
    commonHeaderLines: [
      " bir ",
      "",
      "ikki",
      "uch",
      "to'rt",
      "besh",
      "oltinchi",
    ],
    documents: {
      KITCHEN: {
        fontSizePx: 100,
        titleSizePx: 2,
        density: "COMPACT",
        lineHeight: 4,
        headerLines: ["x".repeat(130)],
        fields: { itemPrices: true, payments: false, orderNumber: "no" },
      },
    },
  });

  assert.equal(normalized.documents.RECEIPT.businessNameEnabled, false);
  assert.equal(normalized.documents.RECEIPT.logoEnabled, false);
  assert.equal(normalized.documents.KITCHEN.businessNameEnabled, false);
  assert.equal(normalized.documents.KITCHEN.logoEnabled, false);
  assert.deepEqual(normalized.commonHeaderLines, [
    "bir",
    "ikki",
    "uch",
    "to'rt",
    "besh",
  ]);
  assert.equal(normalized.documents.KITCHEN.fontSizePx, 24);
  assert.equal(normalized.documents.KITCHEN.titleSizePx, 10);
  assert.equal(normalized.documents.KITCHEN.density, "COMPACT");
  assert.equal(normalized.documents.KITCHEN.titleEnabled, true);
  assert.equal(normalized.documents.KITCHEN.lineHeight, 2);
  assert.equal(normalized.documents.KITCHEN.headerLines[0].length, 100);
  assert.equal(normalized.documents.KITCHEN.fields.itemPrices, true);
  assert.equal(normalized.documents.KITCHEN.fields.payments, false);
  assert.equal(normalized.documents.KITCHEN.fields.orderNumber, true);
  assert.equal(normalized.documents.RECEIPT.title, "MIJOZ CHEKI");
});

test("saved per-kind branding overrides legacy common visibility", () => {
  const normalized = normalizeReceiptPrintProfile({
    businessName: "Eski nom",
    logoEnabled: false,
    businessNameEnabled: false,
    documents: {
      KITCHEN: {
        logoEnabled: true,
        businessNameEnabled: true,
        businessName: "Oshxona nomi",
      },
    },
  });

  assert.equal(normalized.documents.RECEIPT.logoEnabled, false);
  assert.equal(normalized.documents.RECEIPT.businessNameEnabled, false);
  assert.equal(normalized.documents.KITCHEN.logoEnabled, true);
  assert.equal(normalized.documents.KITCHEN.businessNameEnabled, true);
  assert.equal(normalized.documents.RECEIPT.businessName, "Eski nom");
  assert.equal(normalized.documents.KITCHEN.businessName, "Oshxona nomi");
});

test("dining and takeaway order types are not printed as customer notes", () => {
  for (const orderType of ["Zal", "Olib ketish"]) {
    const html = printableReceiptHtml({
      content: {
        orderType,
        orderNotes: "  ",
        items: [{ productName: "Tea", notes: " \n\t " }],
      },
    });
    assert.doesNotMatch(html, /Izoh:/);
    assert.ok(html.includes(orderType));
  }
});

test("default receipt footer can be disabled per document without hiding custom footer lines", () => {
  const profile = defaultReceiptPrintProfile();
  profile.documents.RECEIPT.defaultFooterEnabled = false;
  const render = (documentType: string) =>
    printableReceiptHtml(
      { documentType, content: { documentType } },
      { paperFormat: "ROLL", paperWidthMm: 80 },
      profile,
    );

  assert.doesNotMatch(render("RECEIPT"), /Xaridingiz uchun rahmat/);
  assert.match(render("KITCHEN"), /Tayyorlash uchun/);

  profile.documents.RECEIPT.footerLines = ["Tashrifingiz uchun rahmat"];
  assert.match(render("RECEIPT"), /Tashrifingiz uchun rahmat/);
  assert.doesNotMatch(render("RECEIPT"), /Xaridingiz uchun rahmat/);
});

test("version-two receipt settings migrate with default footer enabled", () => {
  const migrated = migrateStoredReceiptPrintProfile({
    schemaVersion: 2,
    documents: { RECEIPT: { title: "MIJOZ CHEKI" } },
  });
  assert.equal(migrated.schemaVersion, 4);
  assert.equal(migrated.documents.RECEIPT.defaultFooterEnabled, true);
});

test("shift report renders ranked product quantities, totals, escaping and printer paper size", () => {
  const html = printableReceiptHtml(
    {
      documentType: "SHIFT_REPORT",
      content: {
        documentType: "SHIFT_REPORT",
        shift: {
          id: "shift-1",
          shiftNumber: 13,
          openedAt: "2026-10-09 09:00",
          closedAt: "2026-10-09 18:00",
          expectedCash: "30000",
          closingBalance: "30000",
          cashDifference: "0",
          salesTotal: "23000",
          cashTotal: "1000",
          terminalTotal: "2000",
          clickTotal: "3000",
          paymeTotal: "4000",
          familiarTotal: "6000",
          otherPaymentTotal: "7000",
          branch: { id: "branch-1", name: "<Sergeli>" },
          employee: { firstName: "Ali", lastName: "Valiyev" },
        },
        productSales: [{ productName: "Lavash & choy", quantity: "2" }, { productName: "Burger <large>", quantity: "11" }],
        orders: [
          {
            id: "order-1",
            displayOrderNumber: "M-1",
            status: "SERVED",
            total: "17000",
            items: [{ productName: "Lavash & choy", quantity: "2" }],
          },
          {
            id: "order-2",
            orderNumber: "M-2",
            status: "CANCELLED",
            total: "5000",
            items: [{ productName: "Burger", quantity: "1", status: "CANCELLED" }],
          },
        ],
      },
    },
    { paperFormat: "LABEL", paperWidthMm: 90, paperHeightMm: 80 },
  );

  assert.match(html, /@page\{size:90mm 80mm;margin:0\}/);
  for (const [label, amount] of [["Naqd tushum", "1"], ["Karta tushumi", "2"], ["Click tushumi", "3"],
    ["Pay me tushumi", "4"], ["Tanishlarga tushumi", "6"], ["Boshqa to&#039;lovlar", "7"], ["Jami savdo tushumi", "23"]]) {
    assert.match(html, new RegExp(label + "</dt><dd>" + amount + ".000"));
  }
  assert.match(html, /Burger &lt;large&gt;<\/td><td>11/);
  assert.ok(html.indexOf("Burger &lt;large&gt;") < html.indexOf("Lavash &amp; choy"));
  assert.doesNotMatch(html, /#M-1|#M-2|Buyurtmalar summasi/);
  assert.match(html, /Lavash &amp; choy/);
  assert.match(html, /&lt;Sergeli&gt;/);
  assert.match(html, /Buyurtmalar soni: 2/);

  assert.doesNotMatch(html, /<Sergeli>/);
});

test("shift report keeps missing money distinct from zero and uses Tashkent time", () => {
  const html = printableReceiptHtml({
    documentType: "SHIFT_REPORT",
    content: {
      documentType: "SHIFT_REPORT",
      shift: {
        id: "shift-2",
        shiftNumber: 14,
        openedAt: "2026-10-09T14:30:00.000Z",
        expectedCash: null,
        closingBalance: "",
        cashDifference: null,
        salesTotal: null,
        branch: { id: "branch-1", name: "Sergeli" },
      },
      orders: [
        {
          id: "order-3",
          orderNumber: "M-3",
          status: "SERVED",
          createdAt: "2026-10-09T14:30:00.000Z",
          total: null,
          items: [],
        },
      ],
    },
  });

  assert.match(html, /Kutilgan naqd<\/dt><dd>Ma&#039;lumot yo&#039;q/);
  assert.match(html, /Haqiqiy naqd<\/dt><dd>Ma&#039;lumot yo&#039;q/);
  assert.match(html, /09\/10\/2026/);
  assert.match(html, /19:30/);
  assert.match(html, /Mahsulotlar bo.yicha ma.lumot yo.q/);
});

test("hall and takeaway are equally bold and five pixels above the document font", () => {
  for (const type of ["RECEIPT", "KITCHEN", "CANCELLATION", "REFUND"] as const) {
    const profile = defaultReceiptPrintProfile();
    profile.documents[type].fontSizePx = 14;
    const render = (orderType: string) => printableReceiptHtml(
      { documentType: type, content: { orderType } },
      { paperFormat: "ROLL", paperWidthMm: 58 }, profile,
    );
    assert.match(render("Olib ketish"), /\.order-type-emphasis \{ font-size: 19px; font-weight: 700;/);
    assert.match(render("PICKUP"), /<strong class="order-type-emphasis">Olib ketish<\/strong>/);
    assert.match(render("Zal"), /<strong class="order-type-emphasis">Zal<\/strong>/);
    assert.match(render("Zalda"), /<strong class="order-type-emphasis">Zalda<\/strong>/);
    assert.match(render("DINE_IN"), /<strong class="order-type-emphasis">Zal<\/strong>/);
    assert.doesNotMatch(render("Yetkazib berish"), /<strong class="order-type-emphasis">/);
    profile.documents[type].fields.orderType = false;
    assert.doesNotMatch(render("TAKEAWAY"), /<strong class="order-type-emphasis">/);
    assert.doesNotMatch(render("Zalda"), /<strong class="order-type-emphasis">/);
  }
});

test("receipt item quantities use uppercase X, the exact separator and two extra pixels", () => {
  const profile = defaultReceiptPrintProfile();
  profile.documents.RECEIPT.fontSizePx = 14;
  const html = printableReceiptHtml(
    { content: { orderType: "Olib ketish", items: [{ name: "Lavash & pishloq", quantity: 2 }] } },
    { paperFormat: "ROLL", paperWidthMm: 58 }, profile,
  );
  assert.match(html, /\.item-quantity \{ font-size: 16px; font-weight: 700; \}/);
  assert.match(html, /<strong class="item-quantity">2X<\/strong> --- Lavash &amp; pishloq/);
  assert.match(html, /\.order-type-emphasis \{ font-size: 19px; font-weight: 700;/);
});

test("compact selected shift report fits thermal layout without empty groups or product details", () => {
  const html = printableReceiptHtml({
    documentType: "SHIFT_REPORT",
    content: {
      reportFormat: "COMPACT_ORDERS",
      shift: { shiftNumber: 89, openedAt: "2026-12-09T14:30:00Z" },
      orders: [{
        id: "pending", orderNumber: "P-5", status: "PREPARING", total: "19000",
        items: [{ productName: "Should not appear", quantity: "2" }],
      }],
    },
  }, { paperFormat: "ROLL", paperWidthMm: 58 });

  assert.match(html, /width:52mm/);
  assert.match(html, /Smena #89 hisoboti/);
  assert.match(html, /Ochiq smena: yakuniy hisobot emas/);
  assert.match(html, /Sotilgan mahsulotlar/);
  assert.doesNotMatch(html, /#P-5/);
  assert.doesNotMatch(html, /Should not appear|Buyurtma \/ tarkibi|Topshirilgan \/ yakunlangan: 0/);
});

test("Windows prints product names without placeholder variants, but keeps named sizes", () => {
  const html = printableReceiptHtml({ content: { items: [
    { name: "Flash", variant: "Standart", quantity: 1 },
    { productName: "Chili", variantName: " ASOSIY ", quantity: 2 },
    { name: "Lavash", variant: "Katta", quantity: 1 },
    { name: "Cola", variant: "0.5 L", quantity: 1 },
  ] } });
  assert.match(html, / --- Flash<\/div>/);
  assert.match(html, / --- Chili<\/div>/);
  assert.match(html, / --- Lavash \(Katta\)/);
  assert.match(html, / --- Cola \(0\.5 L\)/);
  assert.doesNotMatch(html, /\(standart\)|\(\s*asosiy\s*\)/i);
});


test("an unpaid delivery slip cannot look like a paid sale on Windows", () => {
  const profile = defaultReceiptPrintProfile();
  profile.documents.RECEIPT.title = "CUSTOM SALES TITLE";
  profile.documents.RECEIPT.titleEnabled = false;
  const html = printableReceiptHtml({
    documentType: "ORDER_SLIP",
    content: { documentType: "ORDER_SLIP", orderType: "Yetkazib berish", orderNumber: "42", total: "20 000",
      payments: [{ method: "CASH", amount: "20 000" }] },
  }, { paperFormat: "ROLL", paperWidthMm: 80 }, profile);
  assert.match(html, /TO'LANMAGAN/);
  assert.match(html, /To'lov yetkazilganda olinadi/);
  assert.doesNotMatch(html, /CUSTOM SALES TITLE|MIJOZ CHEKI|Naqd|Xaridingiz uchun rahmat/);
});
