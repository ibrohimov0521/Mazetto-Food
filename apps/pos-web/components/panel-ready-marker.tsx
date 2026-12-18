"use client";
import { useEffect } from "react";

export function PanelReadyMarker() {
  useEffect(() => {
    document.documentElement.dataset.mzPanelReady = "true";
    window.dispatchEvent(new Event("mazetto:panel-ready"));
  }, []);
  return null;
}
