"use client";

import { compactAdmin } from "./density";
import { posLink } from "./router-link";
import { RowAction as SharedRowAction } from "@mazetto/ui";

import { useState, type ComponentProps } from "react";
import { DataTable as SharedDataTable } from "@mazetto/ui";

export {
  type DataTableColumn,
  type DataTableSort,
  type SortDirection,
} from "@mazetto/ui";

export function DataTable<T>({
  scrollHeightClass = "",
  readOnlySelection = false,
  ...props
}: ComponentProps<typeof SharedDataTable<T>> & { readOnlySelection?: boolean }) {
  const key = readOnlySelection ? JSON.stringify(props.rows.map(props.getRowKey)) : "";
  const [selection, setSelection] = useState<{key:string;ids:string[]}>({key:"",ids:[]});
  const ids = selection.key === key ? selection.ids : [];
  if (selection.key !== key) setSelection({key,ids:[]});

  return (
    <>
      {readOnlySelection && ids.length > 0 ? <div className="flex flex-wrap items-center gap-2 border-b border-mz-border px-3 py-1 text-sm text-mz-text">
        <span role="status">{ids.length} ta tanlandi · faqat ko‘rish; tarix o‘zgarmaydi</span>
        <button type="button" className="min-h-11 px-2 text-mz-info" onClick={() => setSelection({key,ids:[]})}>Tanlovni bekor qilish</button>
      </div> : null}
      <SharedDataTable
        {...props}
        {...(readOnlySelection ? {selectable:true,selectedKeys:ids,onSelectionChange:(next:string[])=>setSelection({key,ids:next}),selectionLabel:"Bu sahifadagi yozuvlarni belgilash"} : {})}
        compact
        scrollHeightClass={"mz-workspace-table " + scrollHeightClass}
      />
    </>
  );
}

export const RowAction = compactAdmin(
  (props: Omit<ComponentProps<typeof SharedRowAction>, "LinkComponent">) =>
    <SharedRowAction {...props} {...(props.href?.startsWith("/admin/") ? { LinkComponent: posLink } : {})} />,
  "mz-density-row-action",
);
