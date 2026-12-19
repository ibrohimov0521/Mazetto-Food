# Mazetto Food UX/UI and IA audit coverage

The seven-stage review stack starts from production snapshot `c97013c`.
This is an implementation/verification map for the original audit list, not a
production release record. Earlier phase pages document the shared visual
system and keyboard, locale, viewport, and workflow checks.

| ID | Addressed in | Result |
|---|---|---|
| 1 | #448 | Readable Web status in day/night for both languages and order types. |
| 2 | #448 | Telegram Admin distinguishes delivery en route, delivered, and pickup handed over. |
| 3 | #448 | New editor requires a price or deliberate free-product path; backend validates. |
| 4 | #448 | Larger address controls and named deletion confirmation; cancel sends no delete. |
| 5 | #448 | Dark, aligned tabular revenue values. |
| 6 | #448 | Readable product count beside category title. |
| 7 | #448 | Content-sized, scrollable product editor tabs. |
| 8 | #448 | Restaurant-scoped customer search before pagination; 51st-record case tested. |
| 9 | #450 | Permission-scoped staff search and filters; 201st-record case tested. |
| 10 | #451 | One product action dock with quantity, price and accessible final options. |
| 11 | #451 | Product detail no longer repeats the catalog; capped related items and return context. |
| 12 | #451 | Distinct immediate add and configure actions. |
| 13 | #451 | Readable catalog card summary and complete source description in detail. |
| 14 | #451, #450 | Real active campaign assets surface earlier; Admin offers preview before save. |
| 15 | #451 | One cart checkout action and visible delivery/final summary. |
| 16 | #451 | Deduplicated address; final submit uses existing calculated total. |
| 17 | #453 | Active orders lead with tracking/help; Web reorder is history-only and additive, so it never replaces a cart. |
| 18 | #453 | One current status and chronological timeline; truthful finished history and verified times only. |
| 19 | #453 | Telegram details heading gains focus and scrolls into view immediately. |
| 20 | #453 | Compact fresh-only GPS map; expired location shows known time without the pin, not a fabricated ETA. |
| 21 | #452 | Consistent Telegram add/configure and quantity touch targets. |
| 22 | #452 | Compact, scoped own-account profile with existing status notices. |
| 23 | #452 | Explicit Telegram continue/review/submit actions showing the real quote. |
| 24 | #452 | One search reset; focus stays in search. |
| 25 | #450 | Compact shift workspace and first-row actions on mobile. |
| 26 | #450 | One report hierarchy and compact controls. |
| 27 | #450 | All three homepage editor sections plus mobile/desktop preview. |
| 28 | #450 | Visibility controls separated from guarded, named deletion. |
| 29 | #450 | No bulk order action until explicitly selected; archive safeguards retained. |
| 30 | #450 | Telegram audience, campaign outcomes, and failure views grouped with existing rights. |
| 31 | #450 | Receipts and search first; print failure count on secondary tab. |
| 32 | #450 | Uzbek settings copy explains effects before technical detail. |
| 33 | #450 | Nine Admin navigation domains, direct single links, scoped local pins. |
| 34 | #451 | Accessible show/hide password on the existing sign-in, without inventing a reset flow. |
| 35 | #451, #452 | Deterministic Uzbek/Russian currency, counts and calendar rollover on Web and Telegram. |
| 36 | #450 | Branch-first inventory with two operational views and separate references. |
| 37 | #451 | Primary contact/location and secondary social links. |

Phase 2 (#449) applies the visual foundation across customer Web, Telegram, and
POS/Admin. The final phase adds opt-in personalization and operational discovery,
not a new set of numbered findings. Physical device, on-site printing/GPS, and
traffic behavior are not inferred from isolated browser tests.
