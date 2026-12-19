# UX audit · Phase 7: optional discovery and operational overview

This is the final review-stack stage. The [coverage map](UX-IA-AUDIT-COVERAGE.md)
lists all 37 numbered findings; this stage implements the separate creative
recommendations without changing payment, ordering, printing, or courier state.

- Signed-in customers may explicitly reveal up to four available menu items from
  their own favorites and completed orders. The protected, private/no-store
  endpoint returns only product IDs, in bounded alternating groups. The UI
  intersects those IDs with the current public/branch catalog and uses current
  catalog prices. Guests see the original menu without personal requests.
- A meal already in the Web cart can prompt at most one current drink and one
  sauce from stable catalog categories. Optional add is deliberate and preserves
  all existing lines; configurable items open the product selector. No offer is
  shown for an opaque set-only cart. The server quote, not the suggestion,
  determines checkout totals.
- No set-savings badge is shown. Bundle rows may have no component product ID,
  use free-form units, and do not capture exact variants/add-ons. The current
  customer API has no authoritative exact-price equivalence contract; comparing
  display prices would not be a defensible savings claim.
- The customer Web and Telegram active tracking cards from Phase 6 are retained.
  No new ETA, tracking request, or mapping provider is added.
- Admin shows permission-scoped pending orders, dead-letter print jobs,
  inventory low/out-of-stock positions, today's non-archived closed cashier
  differences, and couriers with an order handed over and on the road. Known
  zero is distinct from unavailable; the latter is not shown as zero.
- Admin search is explicit and on demand with scoped, minimal projections and
  at most four matches per allowed domain. Queries stay out of URLs; private
  no-store responses, rate limits and database deadlines apply. The legacy
  ownership-ambiguous catalog is unavailable in multi-tenant search.

A same-fixture 390px loopback comparison against Phase 6 retained five guest
Home startup calls and made no personalization request. Guest decoded assets:
JS 826,086 → 828,333 B (+0.3%), CSS 112,779 → 112,973 B (+0.2%).
Admin dashboard startup requests went from 10 to 7 (including the unchanged
device heartbeat); one count-only request replaced four full order-list reads,
and search made no startup request. Admin decoded JS 731,361 → 739,878 B (+1.2%),
CSS 87,183 → 87,883 B (+0.8%). Neither surface added a JS or CSS file request.
These are fixture measurements, not field latency or native-device benchmarks.

The browser tests cover five widths, Uzbek/Russian customer flows, guest and
signed-in cases, and restricted Admin users. The isolated PostgreSQL fixtures
test account, branch and tenant separation and use seeded data only. The Uzbek
standalone preview used an uncommitted explicit locale prefix for loopback
routing; production routing was not modified.
