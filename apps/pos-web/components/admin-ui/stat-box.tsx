"use client";

import { compactAdmin } from "./density";
import { InfoBox as SharedInfoBox } from "@mazetto/ui";
import { StatGrid as SharedStatGrid } from "@mazetto/ui";

import { posLink } from "./router-link";
import { StatBox as SharedStatBox } from "@mazetto/ui";
import type { StatBoxProps as SharedStatBoxProps } from "@mazetto/ui";

export { type StatTone } from "@mazetto/ui";
export type StatBoxProps = Omit<SharedStatBoxProps, "LinkComponent">;

export function StatBox({ className = "", ...props }: StatBoxProps) {
  return <SharedStatBox {...props} className={`mz-density-stat-box ${className}`} LinkComponent={posLink} />;
}

export const InfoBox = compactAdmin(SharedInfoBox, "mz-density-info-box");

export const StatGrid = compactAdmin(SharedStatGrid, "mz-density-stat-grid");
