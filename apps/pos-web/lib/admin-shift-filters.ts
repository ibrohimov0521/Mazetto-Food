import { tashkentDateStartUtc } from "./tashkent-date-range.mjs";

export const adminShiftPageSize = 25;

type ShiftFilters = {
  status: string;
  branchId: string;
  from: string;
  to: string;
  offset: number;
  archived: boolean;
};

function validDate(value: string | null) {
  if (!value) return "";
  try {
    tashkentDateStartUtc(value);
    return value;
  } catch {
    return "";
  }
}

export function readAdminShiftFilters(params: Pick<URLSearchParams, "get">): ShiftFilters {
  const archived = params.get("view") === "archive";
  const status = params.get("status");
  const offset = Number(params.get("offset"));
  return {
    archived,
    status: status === "CLOSED" || (status === "OPEN" && !archived) ? status : "",
    branchId: params.get("branchId")?.slice(0, 128) ?? "",
    from: validDate(params.get("from")),
    to: validDate(params.get("to")),
    offset: Number.isSafeInteger(offset) && offset > 0 && offset <= 2_147_483_647 && offset % adminShiftPageSize === 0 ? offset : 0,
  };
}

export function adminShiftParams(filters: ShiftFilters) {
  const params = new URLSearchParams();
  if (filters.archived) params.set("view", "archive");
  if (filters.status) params.set("status", filters.status);
  if (filters.branchId) params.set("branchId", filters.branchId);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.offset) params.set("offset", String(filters.offset));
  return params;
}

export function adminShiftListHref(params: URLSearchParams) {
  const query = params.toString();
  return query ? `/admin/shifts?${query}` : "/admin/shifts";
}
