"use client";

import { useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "../../components/auth/auth-provider";
import { canAccessStaffWorkspace, getPrimaryRedirect } from "../../lib/auth";

export default function StaffWorkspaceLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { isReady, user } = useAuth();
  const allowed = isReady && canAccessStaffWorkspace(user, pathname);
  const redirectTo = !isReady || allowed
    ? null
    : user ? getPrimaryRedirect(user) : "/login";

  useEffect(() => {
    if (redirectTo) router.replace(redirectTo);
  }, [redirectTo, router]);

  // Do not mount data loads, mutations, or offline effects from a denied panel.
  return allowed ? <>{children}</> : <main className="min-h-screen bg-white" />;
}
