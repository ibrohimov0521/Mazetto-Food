"use client";

import { compactAdmin } from "./density";
import { Button as SharedButton } from "@mazetto/ui";
import { GuardedButton as SharedGuardedButton } from "@mazetto/ui";

import { posLink } from "./router-link";
import { ButtonLink as SharedButtonLink } from "@mazetto/ui";
import type { ButtonLinkProps as SharedButtonLinkProps } from "@mazetto/ui";

export {
  type ButtonProps,
  type ButtonSize,
  type ButtonVariant,
} from "@mazetto/ui";

export type ButtonLinkProps = Omit<SharedButtonLinkProps, "LinkComponent">;

export function ButtonLink({ className = "", ...props }: ButtonLinkProps) {
  return <SharedButtonLink {...props} className={"mz-button mz-density-button " + className} LinkComponent={posLink} />;
}

export const Button = compactAdmin(SharedButton, "mz-density-button");

export const GuardedButton = compactAdmin(SharedGuardedButton, "mz-density-button");
