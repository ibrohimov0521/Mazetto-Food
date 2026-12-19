# UX audit · Phase 4: public website browsing and purchasing

This storefront stage covers audit findings 10–16, 34, 35 (web), and 37.

- The item detail has one purchase dock and a genuinely related, bounded product
  list instead of another catalog. Product cards distinguish immediate add from
  configurations. Existing product copy remains available in the detail.
- Active, already configured campaigns are surfaced earlier on the homepage.
  Restaurant contact prioritizes calling and choosing a map provider, with
  existing social links secondary.
- A nonempty cart has one checkout action with fee and total. Checkout shows
  the chosen address once and includes the existing quote in the final action.
- Website money, count and order timestamps share one locale-aware presentation
  (including Tashkent time); this does not change any stored amounts or dates.
- The customer website signs in through its existing passwordless path. The
  password visibility improvement applies to the existing staff login only;
  its restaurant-administrator recovery path remains the same.

The Telegram Mini App, tracking layout/logic, order and payment services,
quotes, catalog records, and native apps are outside this phase. Browser QA
uses loopback fixtures; no real purchase, phone call, account login or customer
record change is required.
