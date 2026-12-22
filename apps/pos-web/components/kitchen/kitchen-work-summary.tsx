"use client";

import { ChevronDown, ListChecks } from "lucide-react";
import { useMemo } from "react";
import { kitchenWorkTotals } from "./kitchen-work-totals.mjs";
import type { KitchenTicket } from "./kitchen-types";

const formatQuantity = new Intl.NumberFormat("uz-UZ", { maximumFractionDigits: 3 });
const stationLabels = { KITCHEN: "Oshxona", BAR: "Bar", RECEIPT: "Chek", NONE: "" };

export function KitchenWorkTotals({ tickets, limited }: {
  tickets: readonly KitchenTicket[];
  limited: boolean;
}) {
  const rows = useMemo(() => kitchenWorkTotals(tickets), [tickets]);

  return (
    <details className="group min-w-0 rounded-mz-card border border-mz-border bg-mz-surface text-mz-text">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-mz-control px-3 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-mz-accent [&::-webkit-details-marker]:hidden">
        <ListChecks aria-hidden="true" className="shrink-0" size={18} />
        <span className="min-w-0 flex-1 break-words">Jami tayyorlanadi</span>
        <span aria-hidden="true" className="rounded-full bg-mz-canvas px-2 py-0.5 tabular-nums">{rows.length} tur</span>
        <ChevronDown aria-hidden="true" className="shrink-0 group-open:rotate-180" size={16} />
      </summary>
      <p className="px-3 pb-1 text-xs text-mz-text-muted">
        {limited ? "Navbatning faqat yuklangan qismi hisoblandi." : "Navbatdagi yangi va hali tayyor bo‘lmagan taomlar."}
      </p>
      {rows.length > 0 ? (
        <ul aria-label="Tayyorlanadigan taomlar miqdori" className="max-h-56 overflow-y-auto px-3 pb-2 text-sm">
          {rows.map((row) => {
            const location = [row.branch, row.printer || stationLabels[row.station]].filter(Boolean).join(" · ");
            return (
              <li className="flex items-start justify-between gap-3 border-t border-mz-border py-1.5" key={row.key}>
                <div className="min-w-0 break-words">
                  <span className="font-medium">{row.product}</span>
                  {row.variant && <span className="ml-1">· {row.variant}</span>}
                  {row.modifiers && <p className="text-xs text-mz-text-muted">+ {row.modifiers}</p>}
                  {row.note && <p className="text-xs">Izoh: {row.note}</p>}
                  {location && <p className="text-xs text-mz-text-muted">{location}</p>}
                </div>
                <span className="shrink-0 font-semibold tabular-nums">{formatQuantity.format(row.thousandths / 1000)} ta</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-3 pb-2 text-sm">Tayyorlanadigan taom yo‘q.</p>
      )}
    </details>
  );
}
