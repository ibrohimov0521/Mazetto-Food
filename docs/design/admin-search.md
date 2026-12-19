# Admin search API

The authenticated admin shell sends a read-only POST to /admin-search with JSON
{ "query": "..." }. Queries are not URL values and the response is private/no-store.
Do not add request-body logging for this endpoint. Query text limits are 2–64
characters, literals are escaped and per-route Redis throttling is 90/minute
through the existing client-address guard. The response contains at most four
items per allowed group, no totals, no contact fields and no inaccessible groups.

Results use name prefix, exact full international phone (customers/staff only),
exact codes or references, and numbered shifts. Recent display order sequences are
looked up for the previous 90 days; full order references aren't date-limited.
Contact data is never part of a destination URL. The lookup uses the existing
verified session tenant and optional branch; a branch-limited account sees
customer results only when there is an order in that branch. Platform roles are
excluded. The legacy catalogue has no direct tenant ownership, so this group is
disabled if more than one restaurant is active, matching the current product
detail restriction. Read-only staff/product roles get exact filtered list links,
not editor links.

Each domain lookup is permission-gated and capped; the PostgreSQL search
transaction has a 600ms per-statement deadline and a 2.2s overall deadline.
It reuses the existing branch/customer/membership access paths and unique indexes;
there is no schema migration. The disposable PostgreSQL fixture includes scoped
positive/negative data and EXPLAIN probes for order reference, recent order
sequence, receipt reference, branch shift and tenant phone index eligibility.
The probes are not production performance measurements. Literal name-prefix
scans are scoped and deadline-limited rather than claiming per-name index speeds.
