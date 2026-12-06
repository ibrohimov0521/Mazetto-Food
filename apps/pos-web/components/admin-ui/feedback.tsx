"use client";

import { compactAdmin } from "./density";
import { EmptyState as SharedEmptyState } from "@mazetto/ui";
import { ErrorState as SharedErrorState } from "@mazetto/ui";
import { SkeletonRows as SharedSkeletonRows } from "@mazetto/ui";

export { Skeleton } from "@mazetto/ui";

export const EmptyState = compactAdmin(SharedEmptyState, "mz-density-empty");

export const ErrorState = compactAdmin(SharedErrorState, "mz-density-error");

export const SkeletonRows = compactAdmin(SharedSkeletonRows, "mz-density-skeleton-rows");
