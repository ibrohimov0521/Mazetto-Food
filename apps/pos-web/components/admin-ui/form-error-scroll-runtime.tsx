"use client";

import { useEffect } from "react";
import { installFormErrorScroll } from "@mazetto/ui/form-error-scroll";

/** Shared runtime also covers forms opened via a desktop-web portal. */
export function FormErrorScrollRuntime() {
  useEffect(() => installFormErrorScroll(), []);
  return null;
}
