"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getAttendanceHistory } from "../../lib/attendance-api";
import { canUseStaffAttendance, type AuthUser } from "../../lib/auth";

export function AttendanceProfileLink({
  user,
  closingMenu,
  desktopShell,
}: {
  user: AuthUser | null;
  closingMenu: () => void;
  desktopShell: boolean;
}) {
  const eligible = canUseStaffAttendance(user) && !desktopShell;
  const scope = eligible
    ? [user?.id, user?.tenantId, user?.branchId, user?.employeeId].join("/")
    : null;
  const [confirmed, setConfirmed] = useState<string | null>(null);

  useEffect(() => {
    if (
      !scope ||
      !navigator.onLine ||
      !window.crypto?.randomUUID ||
      window.navigator.userAgent.includes("MAZETTO-Desktop/") ||
      window.mazettoDesktop
    )
      return;
    const controller = new AbortController();
    void getAttendanceHistory({ before: 1, signal: controller.signal }).then(
      () => {
        if (!controller.signal.aborted) setConfirmed(scope);
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [scope]);

  if (!scope || confirmed !== scope) return null;
  return (
    <Link
      className="flex min-h-11 w-full items-center px-3 py-2 text-left text-sm font-semibold text-mz-text transition hover:bg-mz-surface-sunken focus-visible:outline-2 focus-visible:outline-mz-accent"
      href="/attendance"
      role="menuitem"
      onClick={closingMenu}
    >
      Davomat
    </Link>
  );
}
