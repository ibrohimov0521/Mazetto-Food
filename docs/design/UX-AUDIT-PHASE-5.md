# UX audit · Phase 5: Telegram Mini App

This stage covers audit findings 21–24 and the Mini App portion of 35. Order
tracking layout, GPS freshness, and ETA are left for the next phase. The bot
still sends existing status messages.

- Catalog, cart, and add-on quantity actions use 44px touch targets. One +
  adds a simple product; Tanlash/Выбрать opens options instead of silently
  picking them. Drink subcategories and the existing scroll chrome remain.
- Search uses one clear/recovery action and returns focus to the search field.
- The native profile dialog fetches one bounded, verified own-account preview
  only when opened. It shows the linked name/phone, recent saved addresses and
  available favorites, with real order-history, language, and help actions.
  The endpoint does not write or export data.
- Checkout actions distinguish continuing, reviewing the quote, and submitting.
  The final action uses the exact existing quote amount. The request body,
  in-flight guard, fee/branch/payment rules, and map fallback are unchanged.
- Uzbek remains the default. Russian is an explicit local preference; the
  full Russian message bundle is loaded on demand. The interface supports
  Uzbek/Russian labels, deterministic currency and Tashkent date display, and
  plural quantities. Catalog-authored names remain as supplied when no safe
  translation exists.

The browser suite uses local Telegram SDK and API fixtures, including read-only
profile, checkout, recent orders, manual map selection, and mocked confirmation
requests. It does not place real orders, contact actual customers, or prove
native handset performance.

In a 390px Chromium loopback run against the same mocked catalog, both
baseline and current Uzbek startup made one read-only menu call with the same
script/style request counts. Decoded JS was 618,302 → 638,648 bytes (+3.3%)
and CSS was 73,380 → 76,384 bytes (+4.1%). Opting into Russian loaded one
additional 18,694-byte decoded translation chunk. These are asset sizes, not
handset or network latency measurements.
