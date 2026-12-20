import type { GridLayer, Map as LeafletMap } from "leaflet";

const OSM = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>';
const archivePath = process.env.NEXT_PUBLIC_MAZETTO_MAP_ARCHIVE;

export async function createMazettoBasemap(
  leaflet: typeof import("leaflet"),
  map: LeafletMap,
  locale: string,
  signal: AbortSignal,
): Promise<GridLayer> {
  if (!archivePath) {
    return leaflet.tileLayer(
      process.env.NEXT_PUBLIC_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        maxZoom: 19,
        keepBuffer: 1,
        referrerPolicy: "strict-origin",
        attribution: process.env.NEXT_PUBLIC_MAP_ATTRIBUTION || OSM,
      },
    );
  }
  if (!/^\/maps\/[a-z0-9-]+\.pmtiles$/.test(archivePath))
    throw new Error("Invalid Mazetto map archive path");
  const url = new URL(archivePath, window.location.origin).href;
  const request = new AbortController();
  const abort = () => request.abort();
  signal.throwIfAborted();
  signal.addEventListener("abort", abort, { once: true });
  const timeout = window.setTimeout(abort, 4500);
  const [renderer] = await Promise.all([
    import("protomaps-leaflet"),
    (async () => {
      // Reject HTML/whole-file responses before initializing the renderer.
      const response = await fetch(url, {
        credentials: "omit",
        redirect: "error",
        headers: { Range: "bytes=0-126" },
        signal: request.signal,
      });
      if (response.status !== 206 ||
          !/^bytes 0-126\/\d+$/.test(response.headers.get("content-range") ?? "")) {
        await response.body?.cancel();
        throw new Error("Map archive requires HTTP byte ranges");
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length !== 127 || new TextDecoder().decode(bytes.subarray(0, 7)) !== "PMTiles" || bytes[7] !== 3) {
        throw new Error("Invalid map archive");
      }
    })(),
  ]).finally(() => {
    window.clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
    abort();
  });
  signal.throwIfAborted();
  const canvas = document.createElement("canvas");
  if (!canvas.getContext("2d")) throw new Error("Map canvas is unavailable");
  const navigatorLayer = renderer.leafletLayer({
    url,
    maxDataZoom: 15,
    maxZoom: 19,
    keepBuffer: 1,
    noWrap: true,
    devicePixelRatio: Math.min(2, window.devicePixelRatio || 1),
    flavor: "light",
    lang: locale === "ru" ? "ru" : "uz",
    attribution: OSM + ' · <a href="https://protomaps.com/basemaps" target="_blank" rel="noreferrer">Protomaps</a>',
  });
  if (!map.getContainer().isConnected) throw new Error("Map was closed");
  if (!(navigatorLayer instanceof leaflet.GridLayer))
    throw new Error("Unsupported map renderer");
  return navigatorLayer as unknown as GridLayer;
}
