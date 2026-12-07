"use client";

import { compactAdmin } from "./density";
import { RowAction as SharedRowAction } from "@mazetto/ui";

import type { ComponentProps } from "react";
import { DataTable as SharedDataTable } from "@mazetto/ui";

export {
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
      compact
      scrollHeightClass={"mz-workspace-table " + scrollHeightClass}
    />
  );
}

export const RowAction = compactAdmin(SharedRowAction, "mz-density-row-action");
