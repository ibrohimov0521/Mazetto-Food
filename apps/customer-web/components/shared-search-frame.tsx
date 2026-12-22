"use client";

import type { ReactNode, MouseEvent } from "react";

type SearchFrameProps = {
  children: ReactNode;
  showLeadingIcon?: boolean;
  className?: string | undefined;
  cancelClassName?: string | undefined;
  cancel?: {
    label: string;
    accessibleLabel?: string;
    onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  };
};

export function SearchFrame({ children, className, cancelClassName, cancel, showLeadingIcon = true }: SearchFrameProps) {
  return (
    <div className={["mz-motion-search", className].filter(Boolean).join(" ")} data-mz-search="" data-search-style={cancel ? "slide" : "glow"}>
      <div className="mz-motion-search__field">
        {showLeadingIcon ? <svg className="mz-motion-search__icon mz-search-icon" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d="m16 16 4.5 4.5" />
        </svg> : null}
        {children}
      </div>
      {cancel ? (
        <div className="mz-motion-search__cancel-slot">
          <button className={["mz-motion-search__cancel", cancelClassName].filter(Boolean).join(" ")} aria-label={cancel.accessibleLabel} onClick={cancel.onClick} type="button">
            {cancel.label}
          </button>
        </div>
      ) : null}
    </div>
  );
}
