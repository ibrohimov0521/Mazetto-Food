# Set component variants
Each row can optionally identify one specific inventory/catalog variant. Selecting a
different product clears the previous variant. An explicitly linked variant must
be an active choice belonging to that product; new component links must be
global or share the set's branch. A removed or disabled choice is shown as
unavailable, and the cart comparison cannot fall back to a different size.
Existing unqualified rows compare only against a product without variants or
against its sole active default variant. Unknown ingredients and quantities,
modified items, and incomplete or mismatched sets cannot show savings.

The nullable migration does not infer or backfill variants. Apply it only
after a restore rehearsal and before rolling out the code that selects the new
column. The old app tolerates the extra column, so an app rollback does not
require dropping the column or deleting any confirmed mappings. Use the
standard release gate and never overwrite a live recipe based on title or size
similarity. Existing customer order snapshots, receipts, amounts, and inventory
are not changed by this migration.
