import type { ReactNode } from "react";

/** Native, closed-by-default disclosure for secondary directory information. */
export function DirectoryDisclosure({
  title,
  children,
  className = "",
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <details className={`min-w-0 ${className}`}>
      <summary data-mz-disclosure-control="" className="min-h-11 cursor-pointer rounded-mz-control px-3 py-3 text-sm font-semibold text-mz-text focus-visible:outline-2 focus-visible:outline-mz-primary">
        {title}
      </summary>
      <div className="min-w-0 px-3 pb-3">{children}</div>
    </details>
  );
}
