"use client";

import { compactAdmin } from "./density";
import { Pagination as SharedPagination } from "@mazetto/ui";


const CompactPagination = compactAdmin(SharedPagination, "mz-density-pagination");

export function Pagination(props: React.ComponentProps<typeof SharedPagination>) {
  if (props.offset === 0 && props.count === 0 && !props.isLoading && !props.hasMore) return null;
  return <CompactPagination {...props} />;
}
