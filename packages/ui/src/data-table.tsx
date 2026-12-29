"use client";

import { useId, useState } from "react";
import { EmptyState, SkeletonRows } from "./feedback";
import { Icon, type IconName } from "./icon";
import type { UiLinkComponent } from "./link";

/*
 * Jadval.
 *
 * DESIGN_RULES majburiy qoidasi:
 *   "Tables on desktop must transform appropriately on small screens
 *    rather than causing page overflow."
 *
 * Shuning uchun ikki ko'rinish:
 *   >= md   haqiqiy <table>, `overflow-x-auto` konteyner ichida
 *   <  md   har bir qator kartochkaga aylanadi (label/value juftliklari)
 *
 * Saralash BOSHQARILADIGAN: ko'p ekranlarda ma'lumot serverdan sahifalab
 * keladi, ya'ni jadval o'zi saralay olmaydi — u faqat holatni ko'rsatadi va
 * bosilganini xabar qiladi. Tartibni chaqiruvchi hal qiladi.
 */

export type SortDirection = "asc" | "desc";

export type DataTableSort = {
  key: string;
  direction: SortDirection;
};

export type DataTableColumn<T> = {
  key: string;
  header: string;
  render: (row: T) => React.ReactNode;
  align?: "left" | "right";
  /** Mobil kartochkada bu ustun sarlavha bo'ladi (har jadvalda bittasi). */
  primary?: boolean;
  /** Mobil kartochkada umuman ko'rsatilmaydi. */
  hideOnMobile?: boolean;
  /** Sarlavhani bosish mumkin bo'ladi. `onSort` berilgan bo'lishi shart. */
  sortable?: boolean;
};

/**
 * Qator amali uchun ikonka tugmasi.
 *
 * 36px — sensorli ekranda (1024×600 POS) barmoq uchun; jadval katagi 44px
 * balandlikda bo'lgani uchun sig'adi.
 */
export function RowAction({
  icon,
  label,
  onClick,
  href,
  LinkComponent,
  tone = "neutral",
  className: customClassName = "",
}: {
  icon: IconName;
  /** Ekran o'quvchi uchun — ikonka yolg'iz ma'no tashimaydi. */
  label: string;
  onClick?: () => void;
  href?: string;
  LinkComponent?: UiLinkComponent;
  tone?: "neutral" | "danger";
  className?: string;
}) {
  const className = `grid h-9 w-9 place-items-center rounded-mz-control transition ${
    tone === "danger"
      ? "text-mz-text-muted hover:bg-mz-danger-bg hover:text-mz-danger"
      : "text-mz-text-muted hover:bg-mz-surface-sunken hover:text-mz-info"
  } ${customClassName}`;

  if (href) {
    const Link = LinkComponent ?? "a";
    return (
      <Link aria-label={label} className={className} href={href} title={label}>
        <Icon className="h-4 w-4" name={icon} />
      </Link>
    );
  }

  return (
    <button
      aria-label={label}
      className={className}
      onClick={onClick}
      title={label}
      type="button"
    >
      <Icon className="h-4 w-4" name={icon} />
    </button>
  );
}

export function DataTable<T>({
  columns,
  rows,
  getRowKey,
  isLoading = false,
  emptyTitle = "Ma'lumot yo'q",
  emptyDescription,
  emptyAction,
  emptyIcon,
  caption,
  sort,
  onSort,
  rowActions,
  selectable = false,
  selectedKeys = [],
  onSelectionChange,
  selectionDisabled,
  selectionLabel = "Tanlash",
  scrollHeightClass = "max-h-[70vh]",
  compact = false,
}: {
  columns: DataTableColumn<T>[];
  rows: T[];
  getRowKey: (row: T) => string;
  isLoading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  emptyIcon?: IconName;
  caption?: string;
  sort?: DataTableSort;
  onSort?: (key: string) => void;
  /** Qator amallari — o'ngdagi qo'shimcha ustun. */
  rowActions?: (row: T) => React.ReactNode;
  /** Ko'p qatorli admin amallari uchun ixtiyoriy tanlash ustuni. */
  selectable?: boolean;
  selectedKeys?: string[];
  onSelectionChange?: (keys: string[]) => void;
  selectionDisabled?: (row: T) => boolean;
  selectionLabel?: string;
  /**
   * Jadval konteynerining eng katta balandligi.
   *
   * Bu YOPISHQOQ SARLAVHA uchun kerak: `position: sticky` faqat scroll
   * qiladigan ota-element ichida ishlaydi, ya'ni konteynerda balandlik
   * cheklovi bo'lishi shart. Ba'zi ekranlar 50 qator ko'rsatadi va
   * birinchi ekrandan keyin ustun ma'nosi yo'qolardi.
   */
  scrollHeightClass?: string;
  compact?: boolean;
}) {
  if (isLoading) {
    return (
      <div className={compact ? "mz-density-table-loading" : "p-4"}>
        <SkeletonRows />
      </div>
    );
  }

  const primaryColumn = columns.find((column) => column.primary) ?? columns[0];

  if (rows.length === 0 || !primaryColumn) {
    return (
      <EmptyState
        {...(compact ? { className: "mz-density-empty" } : {})}
        title={emptyTitle}
        {...(emptyDescription ? { description: emptyDescription } : {})}
        {...(emptyAction ? { action: emptyAction } : {})}
        {...(emptyIcon ? { icon: emptyIcon } : {})}
      />
    );
  }

  const secondaryColumns = columns.filter(
    (column) => column !== primaryColumn && !column.hideOnMobile,
  );
  const selectableRows = selectable
    ? rows.filter((row) => !selectionDisabled?.(row)).map(getRowKey)
    : [];
  const allSelected =
    selectableRows.length > 0 &&
    selectableRows.every((key) => selectedKeys.includes(key));
  const toggleRow = (key: string) => {
    if (!onSelectionChange) return;
    onSelectionChange(
      selectedKeys.includes(key)
        ? selectedKeys.filter((item) => item !== key)
        : [...selectedKeys, key],
    );
  };
  const toggleAll = () => {
    if (!onSelectionChange) return;
    onSelectionChange(
      allSelected
        ? selectedKeys.filter((key) => !selectableRows.includes(key))
        : [...new Set([...selectedKeys, ...selectableRows])],
    );
  };

  const mobileActions = compact
    ? columns.filter((column) => column !== primaryColumn && /^(actions?|select)$/.test(column.key))
    : [];
  const ordinaryMobileColumns = secondaryColumns.filter((column) => !mobileActions.includes(column));
  const mobilePreview = ordinaryMobileColumns.slice(0, 2);
  const mobileDetails = columns.filter((column) =>
    column !== primaryColumn && !mobilePreview.includes(column) && !mobileActions.includes(column));
  const mobileSort = compact && onSort ? columns.filter((column) => column.sortable) : [];

  return (
    <>
      {selectableRows.length > 0 ? (
        <label className="flex min-h-11 items-center gap-2 border-b border-mz-border px-3 text-sm font-semibold text-mz-text md:hidden">
          <input
            checked={allSelected}
            onChange={toggleAll}
            ref={(input) => {
              if (input) {
                input.indeterminate = !allSelected && selectableRows.some((key) => selectedKeys.includes(key));
              }
            }}
            type="checkbox"
          />
          Ko‘rinayotganlarni belgilash
        </label>
      ) : null}
      {/* Desktop */}
      <div
        className={`mz-thin-scrollbar hidden overflow-auto md:block ${scrollHeightClass}`}
      >
        <table className="w-full min-w-full border-collapse text-sm">
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-mz-border bg-mz-surface-sunken">
              {selectable ? (
                <th
                  className="sticky top-0 w-12 border-b border-mz-border bg-mz-surface-sunken px-3 py-2.5 text-left"
                  scope="col"
                >
                  <input
                    aria-label={`${selectionLabel}: barchasi`}
                    checked={allSelected}
                    onChange={toggleAll}
                    type="checkbox"
                  />
                </th>
              ) : null}
              {columns.map((column) => (
                <SortableHeader
                  column={column}
                  key={column.key}
                  {...(sort ? { sort } : {})}
                  {...(onSort ? { onSort } : {})}
                />
              ))}
              {rowActions ? (
                <th className="sticky top-0 border-b border-mz-border bg-mz-surface-sunken px-3 py-2.5 text-right text-[13px] font-bold uppercase tracking-wide text-mz-text-muted">
                  Amal
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                className="border-b border-mz-border last:border-b-0 hover:bg-mz-surface-sunken"
                key={getRowKey(row)}
                data-mz-row-selected={selectable && selectedKeys.includes(getRowKey(row)) || undefined}
              >
                {selectable ? (
                  <td className="px-3 py-3 align-middle">
                    <input
                      aria-label={`${selectionLabel}: ${getRowKey(row)}`}
                      checked={selectedKeys.includes(getRowKey(row))}
                      disabled={selectionDisabled?.(row)}
                      onChange={() => toggleRow(getRowKey(row))}
                      type="checkbox"
                    />
                  </td>
                ) : null}
                {columns.map((column) => (
                  <td
                    className={`px-3 py-3 align-middle text-mz-text ${
                      column.align === "right" ? "text-right" : "text-left"
                    }`}
                    key={column.key}
                  >
                    {column.render(row)}
                  </td>
                ))}
                {rowActions ? (
                  <td className="px-3 py-3 align-middle">
                    <div className="flex justify-end gap-1">
                      {rowActions(row)}
                    </div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {compact ? (
        <>
          {onSort && mobileSort.length ? (
            <details className="mz-density-mobile-sort md:hidden">
              <summary>Saralash</summary>
              <div className="flex flex-wrap gap-1 pb-1">
                {mobileSort.map((column) => (
                  <button
                    aria-pressed={sort?.key === column.key}
                    className="min-h-11 rounded-mz-control border border-mz-border px-2 text-sm"
                    key={column.key}
                    onClick={() => onSort(column.key)}
                    type="button"
                  >
                    {column.header}{sort?.key === column.key ? sort.direction === "asc" ? " ↑" : " ↓" : ""}
                  </button>
                ))}
              </div>
            </details>
          ) : null}
          <ul aria-label={caption} className="mz-density-mobile-table md:hidden">
            {rows.map((row) => {
              const key = getRowKey(row);
              return (
                <CompactMobileRow
                  actions={mobileActions}
                  details={mobileDetails}
                  key={key}
                  primary={primaryColumn}
                  preview={mobilePreview}
                  row={row}
                  {...(rowActions ? { rowActions } : {})}
                  {...(selectable ? { selection: {
                    checked: selectedKeys.includes(key),
                    disabled: selectionDisabled?.(row) ?? false,
                    label: `${selectionLabel}: ${key}`,
                    onChange: () => toggleRow(key),
                  } } : {})}
                />
              );
            })}
          </ul>
        </>
      ) : (
      <ul className="space-y-2 p-3 md:hidden">
        {rows.map((row) => (
          <li
            className="rounded-mz-control border border-mz-border bg-mz-surface p-3"
            key={getRowKey(row)}
            data-mz-row-selected={selectable && selectedKeys.includes(getRowKey(row)) || undefined}
          >
            {selectable ? (
              <label className="mb-2 flex items-center gap-2 text-sm text-mz-text-muted">
                <input
                  checked={selectedKeys.includes(getRowKey(row))}
                  disabled={selectionDisabled?.(row)}
                  onChange={() => toggleRow(getRowKey(row))}
                  type="checkbox"
                />
                {selectionLabel}
              </label>
            ) : null}
            <div className="mb-2 text-sm font-semibold text-mz-text">
              {primaryColumn.render(row)}
            </div>
            <dl className="space-y-1">
              {secondaryColumns.map((column) => (
                <div
                  className="flex items-start justify-between gap-3"
                  key={column.key}
                >
                  <dt className="text-[13px] font-medium text-mz-text-muted">
                    {column.header}
                  </dt>
                  <dd className="text-right text-sm text-mz-text">
                    {column.render(row)}
                  </dd>
                </div>
              ))}
            </dl>
            {rowActions ? (
              <div className="mt-3 flex justify-end gap-1 border-t border-mz-border pt-2">
                {rowActions(row)}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      )}
    </>
  );
}

function CompactMobileRow<T>({
  row,
  primary,
  preview,
  details,
  actions,
  rowActions,
  selection,
}: {
  row: T;
  primary: DataTableColumn<T>;
  preview: DataTableColumn<T>[];
  details: DataTableColumn<T>[];
  actions: DataTableColumn<T>[];
  rowActions?: (row: T) => React.ReactNode;
  selection?: { checked: boolean; disabled: boolean; label: string; onChange: () => void };
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const actionElements = rowActions?.(row);
  return (
    <li className="mz-density-mobile-row" data-mz-row-selected={selection?.checked || undefined}>
      <div className="mz-density-mobile-row-head">
        {selection ? (
          <label className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-mz-control">
            <input
              aria-label={selection.label}
              checked={selection.checked}
              className="size-5 accent-mz-info"
              disabled={selection.disabled}
              onChange={selection.onChange}
              type="checkbox"
            />
          </label>
        ) : null}
        <div className="min-w-0 flex-1 break-words text-sm font-semibold" id={`${id}-label`}>
          {primary.render(row)}
        </div>
        {details.length ? (
          <button
            aria-controls={id}
            aria-describedby={`${id}-label`}
            aria-expanded={expanded}
            className="mz-density-row-detail-button"
            onClick={() => setExpanded(!expanded)}
            type="button"
          >
            {expanded ? "Yig‘ish" : "Tafsilot"}
          </button>
        ) : null}
      </div>

      {preview.length ? (
        <dl className="mz-density-mobile-preview">
          {preview.map((column) => (
            <div className="min-w-0" key={column.key}>
              <dt>{column.header}</dt>
              <dd>{column.render(row)}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {details.length ? (
        <div hidden={!expanded} id={id}>
          {expanded ? (
            <dl className="mz-density-mobile-details">
              {details.map((column) => (
                <div className="grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2" key={column.key}>
                  <dt>{column.header}</dt>
                  <dd>{column.render(row)}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      ) : null}

      {actions.length || actionElements ? (
        <div className="mz-density-mobile-actions">
          {actions.map((column) => <div key={column.key}>{column.render(row)}</div>)}
          {actionElements}
        </div>
      ) : null}
    </li>
  );
}

function SortableHeader<T>({
  column,
  sort,
  onSort,
}: {
  column: DataTableColumn<T>;
  sort?: DataTableSort;
  onSort?: (key: string) => void;
}) {
  const isSorted = sort?.key === column.key;
  const canSort = Boolean(column.sortable && onSort);
  const alignClass = column.align === "right" ? "text-right" : "text-left";

  return (
    <th
      aria-sort={
        isSorted && sort
          ? sort.direction === "asc"
            ? "ascending"
            : "descending"
          : undefined
      }
      className={`sticky top-0 border-b border-mz-border bg-mz-surface-sunken px-3 py-2.5 text-[13px] font-bold uppercase tracking-wide ${
        isSorted ? "text-mz-info" : "text-mz-text-muted"
      } ${alignClass}`}
      scope="col"
    >
      {canSort ? (
        <button
          className={`inline-flex min-h-9 items-center gap-1 rounded-mz-control transition hover:text-mz-info ${
            column.align === "right" ? "flex-row-reverse" : ""
          }`}
          onClick={() => onSort?.(column.key)}
          type="button"
        >
          {column.header}
          <Icon
            className={`h-3 w-3 ${isSorted ? "" : "opacity-45"}`}
            name={
              isSorted && sort
                ? sort.direction === "asc"
                  ? "arrowUp"
                  : "arrowDown"
                : "sort"
            }
          />
        </button>
      ) : (
        column.header
      )}
    </th>
  );
}
