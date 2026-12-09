# POS checkout and issued receipt corrections

- The cash field defaults to the current cart total. Counted cash survives reopening or retrying an unchanged cart; changing the cart resets the default. The retry signature incorporates per-unit overrides but keeps its former representation for ordinary checkout.
- Tap the line amount to set or reset the base price per unit for that cart line. Modifiers keep catalog pricing. Newly added items use catalog pricing and do not join a manually priced line. Overrides need an online connection; the backend records the previous price, applied price and cashier with the sale.
- The shared order service blocks individual corrections to an issued receipt for non-admin roles. Authorized admins use the order detail from receipt history with an open, eligible shift and a reason; refund permissions and tenant boundaries are unchanged. The original sale and refund receipts stay in history. Kitchen-only documents retain their existing print-queue and deletion rules.
- Takeaway is bold and +5 px in receipt preview/Windows print rendering. Raw ESC/POS text mode uses the compatible bold, double-height setting at normal width and resets it before printing the remaining text. Physical printers were not tested.
- For a later rollout, deploy the compatible backend before the web renderer or Desktop package: older servers reject the new optional price field. Check the Windows offline guard after updating the package.

## Desktop and web follow-up

- Windows uses the in-app Masshtab control, with manual options starting at 50%; auto-fit keeps its separate readability floor. The native duplicate menu is gone.
- The Desktop app does not offer APK or Windows installer links. Its header always offers the native check/download/install flow when supported. Normal web download links are unchanged.
- At 768 px and wider the POS category strip spans the cart in web and Desktop. The cart can be collapsed without clearing it. Narrow layouts retain their Menu/Order tabs.
- Receipt items use `2X --- Lavash`. Only the quantity is bold and 2 px larger in HTML and Windows previews; raw ESC/POS makes it bold at the native size and resets the styling before the name.
