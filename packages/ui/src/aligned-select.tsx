"use client";

import {
  Children,
  Fragment,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
  type ComponentPropsWithRef,
} from "react";

type Props = ComponentPropsWithRef<"select">;
type Option = { value: string; label: string; disabled: boolean };

const DEFAULT_ROW = 44;
const rowSize = (list: HTMLElement) =>
  Number.parseFloat(getComputedStyle(list).getPropertyValue("--mz-aligned-select-row-size")) || DEFAULT_ROW;
const EDGE = 8;
const pickerProps = new Set(["value", "onChange", "children", "className", "disabled", "id", "title", "tabIndex", "style"]);
const isMetadata = (key: string) => key.startsWith("aria-") || key.startsWith("data-");

function plainText(node: ReactNode): string | null {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) {
    const parts = node.map(plainText);
    return parts.includes(null) ? null : parts.join("");
  }
  return null;
}

function getOptions(children: ReactNode): Option[] | null {
  const options: Option[] = [];
  for (const child of Children.toArray(children)) {
    if (!isValidElement<{ children?: ReactNode; value?: string | number; disabled?: boolean; label?: string; hidden?: boolean }>(child)) return null;
    if (child.type === Fragment) {
      const nested = getOptions(child.props.children);
      if (!nested) return null;
      options.push(...nested);
    } else {
      if (child.type !== "option" || child.props.hidden) return null;
      const text = plainText(child.props.children);
      if (text === null) return null;
      const label = child.props.label ?? text.replace(/\s+/g, " ").trim();
      options.push({ value: String(child.props.value ?? label), label, disabled: Boolean(child.props.disabled) });
    }
  }
  return options.length && new Set(options.map((option) => option.value)).size === options.length ? options : null;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function subscribeToEnvironment(callback: () => void) {
  const colors = window.matchMedia("(forced-colors: active)");
  colors.addEventListener("change", callback);
  return () => colors.removeEventListener("change", callback);
}
const browserSupportsPicker = () => typeof HTMLElement.prototype.showPopover === "function" &&
  !window.matchMedia("(forced-colors: active)").matches;
const serverSupportsPicker = () => false;

export function AlignedSelect({ controlClass, ...props }: Props & { controlClass: string }) {
  const supported = useSyncExternalStore(subscribeToEnvironment, browserSupportsPicker, serverSupportsPicker);
  const options = getOptions(props.children);
  const hasUnsupportedProp = Object.entries(props).some(([name, value]) =>
    value !== undefined && !isMetadata(name) && !pickerProps.has(name));

  // Preserve browser validation, native submission, form resets, groups, and opt-in keyboard handlers.
  if (!supported || !options || (typeof props.value !== "string" && typeof props.value !== "number") || !props.onChange || hasUnsupportedProp) {
    return <select {...props} className={`${controlClass} ${props.className ?? ""}`} />;
  }
  return <Picker options={options} controlClass={controlClass} props={props} />;
}

function Picker({ controlClass, options, props }: { controlClass: string; options: Option[]; props: Props }) {
  const baseId = useId();
  const listId = `${baseId}-list`;
  const metadata = Object.fromEntries(Object.entries(props).filter(([key]) => isMetadata(key)));
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef<HTMLSelectElement>(null);
  const searchRef = useRef({ text: "", timestamp: 0 });
  const match = options.findIndex((option) => option.value === String(props.value));
  const selected = match < 0 ? Math.max(0, options.findIndex((option) => !option.disabled)) : match;
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(selected);

  function close() {
    if (listRef.current?.matches(":popover-open")) listRef.current.hidePopover();
    setOpen(false);
    searchRef.current = { text: "", timestamp: 0 };
  }

  function reveal(index: number) {
    const list = listRef.current;
    if (!list) return;
    const ROW = rowSize(list);
    const edge = index * ROW;
    if (edge < list.scrollTop) list.scrollTop = edge;
    else if (edge + ROW > list.scrollTop + list.clientHeight) list.scrollTop = edge + ROW - list.clientHeight;
  }

  function commit(index: number) {
    const option = options[index];
    close();
    buttonRef.current?.focus({ preventScroll: true });
    const source = sourceRef.current;
    if (!source || !option || option.disabled || option.value === source.value) return;
    // React's select onChange receives a genuine bubbling DOM change event (including target.value).
    source.value = option.value;
    source.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function openList() {
    if (props.disabled || !options.some((option) => !option.disabled)) return;
    setHighlight(options[selected]?.disabled ? options.findIndex((option) => !option.disabled) : selected);
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const button = buttonRef.current;
    const list = listRef.current;
    if (!button || !list) return;

    function place() {
      if (!button || !list) return;
      const ROW = rowSize(list);
      const rect = button.getBoundingClientRect();
      const viewport = window.visualViewport;
      const minY = (viewport?.offsetTop ?? 0) + EDGE;
      const minX = (viewport?.offsetLeft ?? 0) + EDGE;
      const maxY = minY + (viewport?.height ?? document.documentElement.clientHeight) - EDGE * 2;
      const maxX = minX + (viewport?.width ?? document.documentElement.clientWidth) - EDGE * 2;
      if (rect.bottom < minY || rect.top > maxY || rect.right < minX || rect.left > maxX) {
        close();
        return;
      }
      // Row center aligns to the control center. If the list would leave the
      // screen, use the available viewport and scroll the selected row into place.
      const height = Math.min(ROW * options.length, ROW * 7, Math.max(ROW, maxY - minY));
      const width = Math.min(Math.max(176, rect.width), maxX - minX);
      const target = clamp(rect.top + (rect.height - ROW) / 2, minY, maxY - ROW);
      const offset = selected * ROW;
      const maxScroll = ROW * options.length - height;
      const first = Math.max(minY, target - height + ROW, target - offset);
      const last = Math.min(maxY - height, target, target - offset + maxScroll);
      const preferred = target - Math.min(offset, Math.floor(height / ROW / 2) * ROW);
      const top = first <= last ? clamp(preferred, first, last) : clamp(preferred, minY, maxY - height);
      Object.assign(list.style, {
        top: `${top}px`, left: `${clamp(rect.left, minX, maxX - width)}px`,
        width: `${width}px`, height: `${height}px`,
      });
      list.scrollTop = clamp(offset + top - clamp(target, top, top + height - ROW), 0, maxScroll);
    }

    list.showPopover();
    place();
    const handleScroll = (event: Event) => { if (event.target !== list) place(); };
    const handleOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !button.contains(event.target) && !list.contains(event.target)) close();
    };
    const viewport = window.visualViewport;
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", place);
    window.addEventListener("blur", close);
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    document.addEventListener("pointerdown", handleOutside, true);
    return () => {
      if (list.matches(":popover-open")) list.hidePopover();
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("blur", close);
      viewport?.removeEventListener("resize", place);
      viewport?.removeEventListener("scroll", place);
      document.removeEventListener("pointerdown", handleOutside, true);
    };
  }, [open, options.length, selected]);

  function handleKeys(event: KeyboardEvent<HTMLButtonElement>) {
    const { key } = event;
    if (open && key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (open && key === "Tab") {
      close();
      return;
    }
    if (key === " " || key === "Enter") {
      event.preventDefault();
      if (open) commit(highlight);
      else openList();
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End", "PageUp", "PageDown"].includes(key)) {
      event.preventDefault();
      if (!open) {
        openList();
        return;
      }
      const step = ["ArrowUp", "End", "PageUp"].includes(key) ? -1 : 1;
      let next = key === "Home" ? 0 : key === "End" ? options.length - 1 :
        clamp(highlight + step * (key.startsWith("Page") ? 7 : 1), 0, options.length - 1);
      while (options[next]?.disabled) next += step;
      if (next >= 0 && next < options.length) {
        setHighlight(next);
        reveal(next);
      }
      return;
    }
    if (key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    if (!open) openList();
    const now = Date.now();
    const typed = key.toLocaleLowerCase();
    const previous = now - searchRef.current.timestamp < 700 ? searchRef.current.text : "";
    const term = previous === typed ? typed : previous + typed;
    searchRef.current = { text: term, timestamp: now };
    const start = open ? highlight : selected;
    for (let i = 0; i < options.length; i++) {
      const index = (start + i + (term.length === 1 ? 1 : 0)) % options.length;
      if (!options[index]?.disabled && options[index]?.label.toLocaleLowerCase().startsWith(term)) {
        setHighlight(index);
        requestAnimationFrame(() => reveal(index));
        break;
      }
    }
  }

  return (
    <>
      <button
        {...metadata}
        aria-activedescendant={open ? `${listId}-${highlight}` : undefined}
        aria-controls={listId}
        aria-describedby={props["aria-describedby"]}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-invalid={props["aria-invalid"]}
        aria-label={props["aria-label"]}
        aria-labelledby={props["aria-labelledby"]}
        className={`${controlClass} ${props.className ?? ""} relative flex items-center justify-between gap-2 text-left focus-visible:ring-2 focus-visible:ring-mz-focus`}
        data-mz-aligned-select=""
        disabled={props.disabled}
        id={props.id}
        onBlur={(event) => {
          // Scrollbar and touch scrolling can temporarily leave focus without
          // a destination; the outside pointer listener handles real dismissal.
          if (event.relatedTarget && !listRef.current?.contains(event.relatedTarget)) close();
        }}
        onClick={() => open ? close() : openList()}
        onKeyDown={handleKeys}
        ref={buttonRef}
        role="combobox"
        style={props.style}
        tabIndex={props.tabIndex}
        title={props.title}
        type="button"
      >
        <span className={`min-w-0 truncate ${open ? "opacity-0" : ""}`}>{options[selected]?.label}</span>
        <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 20 20" fill="none">
          <path d="m5 8 5 5 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <select hidden aria-hidden="true" tabIndex={-1} value={props.value}
        onChange={props.onChange} ref={sourceRef}>{props.children}</select>
      <div aria-label={open ? (props["aria-label"] ?? (props.id ? undefined : options[selected]?.label)) : undefined}
        aria-labelledby={open ? (props["aria-labelledby"] ?? (props.id && !props["aria-label"] ? props.id : undefined)) : undefined}
        className="fixed inset-auto m-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-mz-control border-0 bg-mz-surface p-0 text-sm text-mz-text shadow-mz-overlay ring-1 ring-mz-border-strong"
        id={listId} popover="manual" ref={listRef} role="listbox">
        {open ? options.map((option, index) => (
          <div aria-disabled={option.disabled || undefined} aria-selected={index === selected}
            className={`flex items-center justify-between gap-2 px-3 ${option.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"} ${index === highlight ? "bg-mz-surface-sunken ring-1 ring-inset ring-mz-focus" : ""} ${index === selected ? "font-semibold" : ""}`}
            id={`${listId}-${index}`} key={option.value}
            onClick={() => { if (!option.disabled) commit(index); }}
            onMouseDown={(event) => event.preventDefault()}
            onPointerMove={(event) => { if (event.pointerType === "mouse" && !option.disabled) setHighlight(index); }}
            role="option" style={{ height: "var(--mz-aligned-select-row-size, 44px)" }}>
            <span className="min-w-0 truncate" title={option.label}>{option.label}</span>
            {index === selected ? <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 20 20" fill="none">
              <path d="m4 10 4 4 8-8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg> : null}
          </div>
        )) : null}
      </div>
    </>
  );
}

