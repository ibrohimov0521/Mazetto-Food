"use client";

import type { ComponentProps } from "react";
import { Select } from "@mazetto/ui";

export function StaffSelect(props: Omit<ComponentProps<typeof Select>, "aligned">) {
  return <Select {...props} aligned data-mz-staff-select="" />;
}
