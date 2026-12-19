# UX audit · Phase 2: common visual foundations

This change layers on audit Phase 1. It does not change checkout steps, navigation,
delivery tracking, permissions, payment logic, or API behavior.

| Surface | Existing implementation retained | Applied here |
|---|---|---|
| Customer web | Storefront CSS, semantic light/dark aliases, native address and fulfillment dialogs | Brand and canvas, card/action/input geometry, visible input outline, existing top/bottom shell treatment, fulfillment footer |
| Telegram Mini App | Existing CSS modules, sticky header, native profile dialog, cart/product fixed docks | Brand, target sizes, text/field outlines, shared panel radius, selective glass. Telegram keeps its intentional bright, Uzbek menu even in a dark host. |
| POS admin web | Tailwind semantic theme, shared React Button/Card/Modal, admin density overrides | Shared colors/radii, primary action size, form field boundaries, modal and form dock finish. Dense fine-pointer table row actions keep their compact layout. |

Shared values live in the UI package's design-tokens.css; each app owns its own theme
selection and consumes existing semantic aliases. Glass is just a slightly translucent
surface and shallow shadow, without runtime code, new assets or backdrop blur. The
regular cards, reports and tables remain solid. The existing staff appearance
controls and storefront Uzbek/Russian routing are unchanged.

Browser QA is local and uses fixtures only. The phase-2 test accepts loopback
QA_WEB and QA_POS URLs. Set QA_UX_UZ_PREFIX=/uz if your isolated Next preview
uses explicit locale prefixes; production routing does not require that override.
Native Android/Telegram clients, Windows kiosk hardware, and live production
screens are outside this fixture's coverage.
