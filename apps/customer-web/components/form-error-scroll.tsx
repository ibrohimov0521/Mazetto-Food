"use client";

import { installFormErrorScroll } from "@mazetto/ui/form-error-scroll";
import { useEffect } from "react";

export function FormErrorScroll() {
  useEffect(() => installFormErrorScroll(), []);
  return null;
}
