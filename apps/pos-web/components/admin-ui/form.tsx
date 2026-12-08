"use client";

import { compactAdmin } from "./density";
import { FilterBar as SharedFilterBar } from "@mazetto/ui";
import { FormField as SharedFormField } from "@mazetto/ui";
import { Select as SharedSelect } from "@mazetto/ui";
import { Textarea as SharedTextarea } from "@mazetto/ui";
import { TextInput as SharedTextInput } from "@mazetto/ui";

export {
  Checkbox,
  CheckboxGroup,
  focusFirstInvalidField,
} from "@mazetto/ui";

export const FilterBar = compactAdmin(SharedFilterBar, "mz-density-filter");

export const FormField = compactAdmin(SharedFormField, "mz-density-field");

export const Select = compactAdmin((props: React.ComponentProps<typeof SharedSelect>) => <SharedSelect aligned {...props} />, "mz-density-control");

export const Textarea = compactAdmin(SharedTextarea, "mz-density-control");

export const TextInput = compactAdmin(SharedTextInput, "mz-density-control");
