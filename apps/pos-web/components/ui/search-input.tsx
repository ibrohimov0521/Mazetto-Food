"use client";

import { Search, X } from "lucide-react";
import { useRef, type ComponentPropsWithoutRef } from "react";

type SearchInputProps = Omit<ComponentPropsWithoutRef<"input">, "type" | "aria-label"> & {
  "aria-label": string;
  /** Class added to the enclosing control, for layout only. */
  className?: string;
  onClear?: () => void;
};

export function SearchInput({ className, onClear, ...props }: SearchInputProps) {
  const input = useRef<HTMLInputElement>(null);

  return (
    <div className={`mz-search ${className ?? ""}`}>
      <Search aria-hidden="true" className="mz-search-icon" size={16} />
      <input autoComplete="off" enterKeyHint="search" {...props} ref={input} type="search" />
      {onClear && props.value && !props.disabled ? (
        <button
          aria-label="Qidiruvni tozalash"
          className="mz-search-clear"
          onClick={() => {
            onClear();
            input.current?.focus({ preventScroll: true });
          }}
          type="button"
        >
          <X aria-hidden="true" size={16} />
        </button>
      ) : null}
    </div>
  );
}
