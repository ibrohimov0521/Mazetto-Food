# Admin control density QA

The admin workspace, not the public storefront or POS checkout, owns the density tokens. The Android wrapper renders the staff web panel; Windows bundles that same panel, so an installed Windows copy needs a separate new package. This is not an Android signing or installer release.

| Control | Desktop | Touch / narrow viewport |
| --- | --- | --- |
| Button, tab, pagination, compact Back | 32px minimum, 13px semibold | 44px minimum target |
| Text input and select | 34px minimum, 14px | 44px minimum, 16px input text |
| Editor fields | Short fields max 32rem, numeric/date/time max 16rem, multiline max 48rem | Clamp to available width |
| Long form actions | Fixed bottom-end plus scroll clearance; hide during scrolling, restore after 180ms | Safe-area-aware, don't hide while keyboard focus is in the action bar |
| Modal actions | Sticky to the modal viewport, not the page bottom | Keep reachable while scrolling the dialog |

- Buttons use role-specific colors. Do not shrink the target of icon-only Back, mobile primary actions, or permission and confirmation controls just to match desktop.
- Back uses a verified internal parent. Dashboard has no self-referential Back destination. Fullscreen receipt printing remains an independent output workflow.
- Not all actions are form submissions: filters, search, immediate switches and destructive confirmations must retain their own semantics.
- Browser: `POS_WEB_URL=http://127.0.0.1:3096 node apps/pos-web/test/admin-controls.qa.mjs` after starting POS web locally. Uses only fixtures; missing fixture resources intentionally show the error state. This does not replace authenticated production or device smoke.

## Sidebar and single-choice filters

- Sidebar controls are flat at rest, including the download shortcuts. The current destination uses an inset accent marker and persistent fill; expanding a different group does not select it. Hover/focus gives an inactive item a temporary fill. Touch users get the current-page and pressed states without relying on hover.
- Where supported, the admin picker covers the initiating control with the current row and hides the label behind it. At viewport edges it moves and scrolls as needed, keeping one visible selected label. It supports touch/pointer selection, keyboard navigation and Escape.
- Native selects stay available when browser popovers are unavailable, in forced-colors mode, or when a control relies on native form semantics (for example a named, required, multi-select, or uncontrolled input). Non-admin surfaces do not opt into the new picker.
