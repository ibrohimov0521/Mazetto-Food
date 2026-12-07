"use client";

import type { ReactNode } from "react";

/** Scope shared UI components to the compact admin workspace without changing other callers. */
export function compactAdmin<Props extends { className?: string | undefined }>(
  Component: (props: Props) => ReactNode,
  marker: string,
) {
  return function AdminDensityComponent(props: Props) {
    return <Component {...props} className={`${marker} ${props.className ?? ""}`} />;
  };
}
