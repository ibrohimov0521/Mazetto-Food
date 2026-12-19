# UX audit · Phase 6: customer order tracking

This stage covers findings 17–20, following the Telegram Mini App stage.

- The Web order detail prioritizes current status, tracking or help, then one
  vertical timeline. Known timestamps are taken from recorded status changes;
  incomplete steps keep labels without invented dates. The orders page separates
  active orders from genuinely completed/cancelled history. The profile reuses
  its own already-loaded active order data.
- Telegram opens and focuses order details without bringing up the keyboard,
  even before the receipt arrives. It separates last checked time from recorded
  status changes, uses a single timeline and a single contextual refresh, and
  shows a compact last-known order link after checkout or a visit to orders.
  This link starts no additional polling.
- GPS reads remain restricted to the authorized order/account and existing
  assigned courier. Fresh fixes expire after the established 30-second limit.
  Waiting, expired, invalid and offline states do not paint a map; verified
  stale fixes may show their timestamp, never their coordinates. The map uses
  the existing provider and does not promise background tracking or traffic
  estimates. Polls remain bounded and stop when hidden/offline.
- Reorder is in Web order history only. It uses the existing additive flow
  with current prices: existing cart lines remain, and no replacement or new
  write endpoint is introduced. Unavailable products and failed catalog reads
  do not clear the cart.

Browser tests use isolated fixture orders/coordinates and a loopback build,
not actual customers, native GPS, orders, live traffic or measured production
latency.

The 390px loopback startup kept one read-only menu call and the same script
and style counts: decoded JS 638,648 → 644,244 bytes (+0.9%), CSS
76,384 → 78,575 bytes (+2.9%). These are asset sizes, not live latency.
