"use client";

import { compactAdmin } from "./density";
import { posLink } from "./router-link";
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

export const RowAction = compactAdmin(
  (props: Omit<ComponentProps<typeof SharedRowAction>, "LinkComponent">) =>
    <SharedRowAction {...props} {...(props.href?.startsWith("/admin/") ? { LinkComponent: posLink } : {})} />,
  "mz-density-row-action",
);
