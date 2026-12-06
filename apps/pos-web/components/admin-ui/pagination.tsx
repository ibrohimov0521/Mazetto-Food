"use client";

import { compactAdmin } from "./density";
import { Pagination as SharedPagination } from "@mazetto/ui";


export const Pagination = compactAdmin(SharedPagination, "mz-density-pagination");
