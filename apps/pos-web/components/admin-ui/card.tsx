"use client";

import type { ComponentProps } from "react";
import { Card as SharedCard, CardBody as SharedCardBody } from "@mazetto/ui";

export { CardFooter, CardHeader } from "@mazetto/ui";

export function Card({ className = "", ...props }: ComponentProps<typeof SharedCard>) {
  return <SharedCard {...props} className={"mz-card " + className} />;
}

export function CardBody({ className = "", ...props }: ComponentProps<typeof SharedCardBody>) {
  return <SharedCardBody {...props} className={"mz-card-body " + className} />;
}
