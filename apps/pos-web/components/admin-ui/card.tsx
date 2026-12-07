"use client";

import { compactAdmin } from "./density";
import { CardFooter as SharedCardFooter } from "@mazetto/ui";
import { CardHeader as SharedCardHeader } from "@mazetto/ui";

import type { ComponentProps } from "react";
import { Card as SharedCard, CardBody as SharedCardBody } from "@mazetto/ui";


export function Card({ className = "", ...props }: ComponentProps<typeof SharedCard>) {
  return <SharedCard {...props} className={"mz-card " + className} />;
}

export function CardBody({ className = "", ...props }: ComponentProps<typeof SharedCardBody>) {
  return <SharedCardBody {...props} className={"mz-card-body " + className} />;
}

export const CardFooter = compactAdmin(SharedCardFooter, "mz-density-card-footer");

export const CardHeader = compactAdmin(SharedCardHeader, "mz-density-card-header");
