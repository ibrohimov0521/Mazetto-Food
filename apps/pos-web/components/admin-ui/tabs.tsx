"use client";

import { compactAdmin } from "./density";
import { ChipGroup as SharedChipGroup } from "@mazetto/ui";
import { Tabs as SharedTabs } from "@mazetto/ui";

export { type TabItem } from "@mazetto/ui";

export const ChipGroup = compactAdmin(SharedChipGroup, "mz-density-tabs");

export const Tabs = compactAdmin(SharedTabs, "mz-density-tabs");
