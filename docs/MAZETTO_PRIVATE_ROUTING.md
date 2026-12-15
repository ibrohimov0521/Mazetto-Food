# Private Mazetto road routing

Use OSRM with a verified Uzbekistan OpenStreetMap graph built with the same pinned image and MLD algorithm as [the Compose file](../ops/mazetto-routing.compose.yml). The graph directory contains `uzbekistan.osrm*` sidecars, not just the original OSM extract. Keep a dated snapshot, checksums and the prior usable graph. Verify the checksums before replacing it. There is no customer data in the graph.

1. Create a dedicated internal, attachable overlay on the Swarm manager. Inspect the driver and internal flag before attaching either service. Do not use the shared ingress network, publish a port, or configure a public hostname for the router.

   ```sh
   docker network create --driver overlay --attachable --internal mazetto-routing-private
   docker network inspect mazetto-routing-private --format '{{.Driver}} internal={{.Internal}} attachable={{.Attachable}}'
   ```

2. Set `MAZETTO_OSRM_DATA_DIR` to the absolute, verified graph directory and `MAZETTO_OSRM_UID_GID` to its non-root reader UID and GID (for example `1000:1000` only if it matches the graph). Validate the rendered spec and start the isolated router:

   ```sh
   docker compose -p mazetto-routing -f ops/mazetto-routing.compose.yml config --quiet
   docker compose -p mazetto-routing -f ops/mazetto-routing.compose.yml up -d
   ```

3. Attach only the Mazetto backend to the routing overlay through its durable deploy configuration, preserving the backend's existing networks. Set `MAZETTO_PRIVATE_OSRM_URL=http://mazetto-routing:5000`. Confirm a public-business sample route **from the backend network**; a host-only curl does not verify this path. Before wider release, test a controlled delivery on the staff Android device and verify storefront and Telegram tracking, cutoff, payment handoff, and loss of GPS/network. Do not run a real-customer order for a smoke test.

   ```text
   GET /route/v1/driving/69.20441,41.19682;69.22167,41.21395?alternatives=false&overview=full&geometries=geojson&steps=true&radiuses=75;100
   ```

The driving profile estimates time without live traffic. GPS sharing is foreground-only on the current staff app; locking the screen or leaving that app can stop updates. The customer must not see an old location as live after its freshness window. Route service failure must not block the courier from completing handoff through the existing payment flow. The delivery radius and fee are verified by the order backend, not by the road-routing system.

**Rollback:** remove the routing environment setting to disable road estimates, or deploy the last reviewed release if tracking UI needs rollback. Do not delete order or shift data. Do not remove the private service/network while a live backend still depends on it.
