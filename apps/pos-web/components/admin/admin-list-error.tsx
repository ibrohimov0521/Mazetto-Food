"use client";

import { useSyncExternalStore } from "react";
import { ErrorState } from "../admin-ui/feedback";

function subscribeToConnection(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

export function AdminListError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const online = useSyncExternalStore(subscribeToConnection, () => navigator.onLine, () => true);
  return <ErrorState message={online ? message : "Internet aloqasi uzildi. Ulanish tiklangach ro‘yxatni yangilang."} onRetry={onRetry} />;
}
