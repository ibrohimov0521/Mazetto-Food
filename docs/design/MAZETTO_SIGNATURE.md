# Mazetto Signature
Design direction · 2026-12-22

This is a companion to the existing [Mazetto design lock](MAZETTO_DESIGN_LOCK.md), not a replacement for its product and navigation contracts. The goal is a recognizable Uzbek quick-service restaurant brand that is easy to use during a rush, not a cosmetic score.

## Character and visual hierarchy

- **Product:** Mazetto Food ordering and restaurant operations, from the customer counter to the kitchen and courier.
- **Character:** appetizing, energetic, precise.
- **World:** hot food, golden packaging, a deep petrol counter, real food photography. Keep the existing logo and owner-approved food assets.
- **Rich moment:** an editorial hero and real promotional artwork on the storefront. In the staff UI, the actual order, current total, and next action are the focal point.
- **Signature:** golden action/selection and a calm teal rim, consistent concentric shapes and compact typography. No generic gradients, confetti, fake promotions or food claims.

The news/gallery artwork is secondary to selecting food. Desktop can compose a large flagship with genuine configured campaign/photos; mobile keeps useful content reachable with a compact horizontal rail. Missing promotions do not reserve blank space or generate substitute discounts. Product photos, prices, volumes, ordering, variants and modifiers remain based on existing data.

## Shared type and controls

Use the existing shared design tokens (gold, deep teal, ivory, dark panel, semantic status colors). For the local typography candidate, `signature-type.css` defines Manrope 800 for the storefront hero and Inter 400–800 for UI; Latin and Cyrillic are self-hosted under the SIL Open Font License (included). `font-display: optional` keeps the immediate Arial fallback on cold slow links. No runtime font CDN dependency. Do not keep the candidate if it breaks critical geometry or causes a measured unacceptable startup regression.

Calm, compact sections; equal controls have equal hit areas. 44 px touch and icon control, 48 px primary, 52 px financial confirmation; 48 dp native Android action. Preserve concentric rounding; full pills are for navigation, filters and quantity controls. Keep existing search motion, selected indicators and reduced-motion support. No color-only status signals. Contrast: normal text 4.5:1, large text and usable controls 3:1. Avoid visual hierarchy created by excessive borders or shadows.

## Priorities by product

- Web/Telegram: owned food imagery, visible name/volume, one prominent menu action, clear search/category selection, product tap for variants/modifiers and direct plus/minus (required selections still enforced). Exact totals and supported options only. Cart and checkout group information before a stable primary action.
- Admin: genuine exceptions and links to authorized operations, then meaningful KPIs. No fabricated zeros. Preserve branch permissions and filter/search/back state.
- POS/Desktop: existing two-zone catalog/live check, independent scrolling and pinned payment action; dense but readable product rows. Keep transaction, printer, offline recovery, updater and shift rules.
- Kitchen: three-stage board, prominent quantities and real modifiers, existing work totals and age thresholds. Use labels and contrast rather than new invented priority rules.
- Courier: location/address, cash due, next action, map-first flow and Back selection continuity. No unlicensed live traffic, fabricated GPS/ETA, or background permission changes.
- Staff Mobile: same web role UI plus a branded, readable native recovery state and same package/signing lineage. Desktop bundles POS Web, so release and in-place install are verified separately.

## References (patterns, not copied assets)

- [EVOS](https://evos.uz/ru), [Max Way](https://maxway.uz/en), [Sweetgreen](https://www.sweetgreen.com/menu), [McDonald's menu](https://www.mcdonalds.com/us/en-us/full-menu.html): food-first brand, grouping, editorial hierarchy.
- [Toast Quick Order](https://support.toasttab.com/en/article/New-POS-Experience-Ordering-Screens), [Toast KDS](https://pos.toasttab.com/hardware/kitchen-display-system), [Square quick-service](https://squareup.com/us/en/restaurants/quick-service): product entry, visible check, modifiers and scanable kitchen tickets.
- Design advice: independent Codex Astra 6.3 consultation on Dec 22. The earlier 8.5/10 audit is a baseline, not an achieved target or a guarantee.

## Release gates

Use UZ/RU day/night, 320/390/430 and desktop 1024/1200/1440, keyboard/touch, reduced motion/error/offline, card alignment and critical controls. Separate first visible content, actual data readiness and action completion. Record same fixture and viewport before/after; do not use synthetic records as evidence of physical GPS, paper printing, real Android acceptance or a real order. All existing payment/auth/fulfilment and tenant/branch logic stays unchanged.
