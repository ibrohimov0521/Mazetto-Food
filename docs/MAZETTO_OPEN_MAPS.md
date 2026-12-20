# Mazetto open maps | staging and rollout

**Web and Telegram Mini App:** existing Leaflet controls, delivery area and route
overlays, with a lazily loaded Protomaps/PMTiles basemap. Only configure the archive
for the Tashkent deployment. No Yandex account, token, or map request is needed.
**Routes:** private OSRM using the Uzbekistan driving graph; no live traffic.
Android native street tiles and turn-by-turn guidance are not delivered by this change.

## Basemap
- Source: [Protomaps Basemap](https://docs.protomaps.com/basemaps/downloads),
  based on OSM and Natural Earth. Preserve OpenStreetMap contributors attribution
  and Protomaps credit in the map. Do not copy tiles from public OSM tile servers.
- December 19 trial: source build
  `https://build.protomaps.com/20261219.pmtiles` (OSM snapshot 04:00 UTC).
  Use a pinned PMTiles CLI to build a regional archive:
  `pmtiles extract https://build.protomaps.com/20261219.pmtiles tashkent-20261219.pmtiles --bbox=69.08,41.12,69.48,41.46 --maxzoom=15`.
  Run `pmtiles verify tashkent-20261219.pmtiles`. The staging archive is 28,113,824
  bytes; SHA-256 `faf42a4539b634956230026a8624c0e6ae0f4243bb68448914c76734e4d6eb3e`.
  Update the dated filename when refreshing data; never overwrite an immutable URL.
- Serve on the **same origin** as customer-web (including any POS embed's
  customer-web origin), from the deployment's static host or customer-web public
  assets. Set `NEXT_PUBLIC_MAZETTO_MAP_ARCHIVE=/maps/tashkent-20261219.pmtiles` at
  customer-web **build time**. No third-party fetches should appear in tile requests.
  Some reverse proxies/CDNs transform large binary assets; verify the final URL
  serves untransformed `206` for a Range GET (not 200/HTML) and includes
  `Content-Range: bytes 0-126/28113824` for `Range: bytes=0-126`.
  The archive is not tracked in Git. Proxy or mount it separately for release.
- With no archive configured, existing raster provider configuration is retained.
  With archive configured but unavailable, show a map error instead of silently
  using a public tile service. Keep manual address entry available.
- The map archive does not provide address lookup. Configure an owned/private
  `NOMINATIM_URL` if needed. Without it, the application uses the existing pin
  and manual address fields; no customer search terms or coordinates are sent
  to public Nominatim. The staging API had no private geocoder configured when
  checked; rerun checkout with the manual path before promoting.

## Route service
- Run the verified OSRM MLD snapshot with the graph read-only, on a dedicated
  internal network shared only with the backend; never publish port 5000 to
  the Internet. Start with 1 CPU/1 GiB and two threads; consider refreshing
  a smaller graph once RAM/latency is measured at restaurant load.
- Use `osrm-routed -t 2 --algorithm mld --verbosity WARNING /data/uzbekistan.osrm`.
  Keep request URL/access logging disabled (coordinates can be sensitive).
  Keep the provider URL server-only. Customer responses already strip the detailed
  road maneuvers and only return fresh authorized tracking. The staff-only
  `GET courier/orders/:id/navigation` also returns maneuvers when available; it
  shares the short route cache but requires the active assigned courier.
  MapLibre Android 11.7+ can stream this same archive without a WebView, but is
  not bundled by the current javac/aapt2/d8 pilot. A pinned Android dependency
  build, compatible style/glyph assets and a two-phone test are separate steps.
- Set backend runtime `MAZETTO_PRIVATE_OSRM_URL=http://mazetto-routing:5000`
  only after an isolated service is healthy. Confirm missing/no-segment routes do
  not produce a straight line or guessed ETA. Do not reuse browser or APK public
  credentials for the router. Rates, tariffs, order payments, and shift logic
  remain unchanged.

## Verification and switchback
- Stage with Tashkent public landmarks and fixture accounts; use no real orders.
- Run Telegram checkout review and Telegram tracking lifecycle QA over loopback.
  Pass `QA_MAZETTO_MAP_ARCHIVE` with the public asset path; optionally
  `QA_MAZETTO_PUBLIC_ROUTE` points to a JSON result from the backend route helper
  with separate `origin` and `destination`. The test checks drawn street data,
  same-origin byte ranges, live marker, ETA and no customer GPS request.
- Before a live release, verify range responses through the real reverse proxy,
  map and status on physical Android/iOS Telegram, and courier Android GPS
  freshness after screen lock. OSRM time is an estimate, not a traffic guarantee.
- Roll back by restoring the prior customer-web image/build flag and removing
  the backend router configuration. No database change is involved.
