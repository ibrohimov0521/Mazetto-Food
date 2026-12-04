"use client";

import type { ComponentProps } from "react";
import { DataTable as SharedDataTable } from "@mazetto/ui";

export {
  RowAction,
  type DataTableColumn,
  type DataTableSort,
  type SortDirection,
} from "@mazetto/ui";

export function DataTable<T>({
  scrollHeightClass = "",
  ...props
}: ComponentProps<typeof SharedDataTable<T>>) {
  return (
    <SharedDataTable
      {...props}
      scrollHeightClass={"mz-workspace-table " + scrollHeightClass}
    />
  );
}
