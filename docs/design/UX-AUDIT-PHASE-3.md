# UX audit · Phase 3: admin navigation and mobile workspaces

This stage follows the first eight audit findings and the shared visual foundation.
It is limited to the admin panel; customer checkout, delivery tracking, payment,
receipt output, and native app packaging are not changed by its navigation work.

## Coverage

| Finding | Admin workspace |
|---|---|
| 9 | Staff directory filters the permitted restaurant/branch list before pagination. |
| 25 | Shifts prioritize current/archive, compact summary, filters, and the first shift. |
| 26 | Reports keep one report-type hierarchy, with secondary filters and local links distinct. |
| 27 | Homepage editing has three short sections and a responsive before-save preview. |
| 28 | Product visibility and destructive removal use distinct interactions. |
| 29 | Bulk orders require an explicit action with a clear selected count. |
| 30 | Telegram groups audience, campaign results and message delivery errors without moving sending into the web app. |
| 31 | Receipts lead the workspace; search is visible and the print queue is secondary. |
| 32 | Settings explain actions and consequences in plain Uzbek; technical details are secondary. |
| 33 | The sidebar has nine domains and links directly when a user can access only one page in a domain. |
| 36 | Inventory leads with branch and the two daily workflows; reference data is secondary. |

Legacy URLs and route/server authorization remain authoritative. Pinning stores only
up to four currently allowed route roots under the signed-in tenant and membership
on that browser; it neither grants access nor persists private records or URL queries.
Pins are local to the browser, not synchronized between devices.

Testing uses loopback fixtures, a disposable database where needed, and canonical
Admin URLs. Production data and live permissions are not changed by QA. Keep the
proof and remaining verification limits with the draft PR.
