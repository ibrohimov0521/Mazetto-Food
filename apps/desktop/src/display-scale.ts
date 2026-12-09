export const desktopScaleOptions = [50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 110, 125, 150] as const;
export type DesktopScale = "auto" | (typeof desktopScaleOptions)[number];

export function parseDesktopScale(saved: string | null | undefined): DesktopScale {
  return desktopScaleOptions.find((scale) => String(scale) === saved) ?? "auto";
}

export function desktopZoomFactor(scale: DesktopScale, width: number, height: number): number {
  if (scale !== "auto") return scale / 100;
  // Use Electron content bounds (Windows logical pixels, after title and menu bars).
  // Never make text smaller than 75%; at that point responsive layouts take over.
  const fit = Math.min(width / 1100, height / 720, 1);
  return Math.max(75, Math.floor(fit * 20) * 5) / 100;
}

export function desktopWindowSize(workArea: { width: number; height: number }) {
  const width = Math.min(1440, workArea.width);
  const height = Math.min(920, workArea.height);
  return { width, height, minWidth: Math.min(640, width), minHeight: Math.min(480, height) };
}