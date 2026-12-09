"use client";

import { useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { isKitchenTvAccount } from "../../lib/auth";
import { useAuth } from "./auth-provider";

export function KitchenTvWorkspaceGate({ children }: { children: ReactNode }) {
  const { user, isReady } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const redirect = isReady && isKitchenTvAccount(user) && pathname !== "/kitchen/tv";
  useEffect(() => {
    if (redirect) router.replace("/kitchen/tv");
  }, [redirect, router]);
  // Do not mount a workspace shell (including its background tasks) before
  // the session tells us whether this browser is a dedicated display.
  if (!isReady && pathname !== "/login") return <main className="min-h-screen bg-mz-canvas" />;
  return redirect ? <main className="min-h-screen bg-[#0b201f]" /> : children;
}
