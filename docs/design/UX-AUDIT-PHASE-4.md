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

For the 390px Russian product fixture, the same mocked catalog on optimized
builds went from 14 to 9 JavaScript requests (751,085 to 616,087 decoded
bytes) and from 6 to 2 CSS requests (110,133 to 85,031 decoded bytes).
The previous unrestricted catalog GET and repeated detail GET were replaced
by one category-filtered GET in that trace. These are local asset observations,
not production latency or physical-device measurements.

The exact optimized routing was tested on the Russian routes. Uzbek default
locale used an isolated explicit-prefix preview to avoid the existing loopback
rewrite loop; the production routing configuration was not changed.
