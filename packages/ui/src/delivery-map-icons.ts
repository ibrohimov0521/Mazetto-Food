// Static icon markup only. Never interpolate addresses, order data, or other user content.
const courier = '<svg viewBox="0 0 38 42" width="38" height="42" aria-hidden="true" focusable="false"><path d="M19 40.5 13 33.6a17 17 0 1 1 12 0Z" fill="#063f42" stroke="white" stroke-width="2.5" stroke-linejoin="round"/><g fill="none" stroke="white" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.5" cy="24" r="3"/><circle cx="27.5" cy="24" r="3"/><path d="M10.5 24h10l5-9h-4M13 24l2.5-6h7.2L27.5 24"/></g><rect x="9" y="12" width="8" height="6" rx="1.4" fill="#ffda38"/><path d="M11.5 12v2.2h2.9V12" fill="none" stroke="#694f00" stroke-width="1"/></svg>';

const finish = '<svg viewBox="0 0 38 42" width="38" height="42" aria-hidden="true" focusable="false"><path d="M19 40.5 13 33.6a17 17 0 1 1 12 0Z" fill="#ffda38" stroke="#34423a" stroke-width="2.1" stroke-linejoin="round"/><path d="M12.5 27V11.5H27l-2.5 5 2.5 5H12.5" stroke="#183b37" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="#fff9d8"/><path d="M13 12h4v4h-4zm4 4h4v4h-4zm4-4h4v4h-4z" fill="#183b37"/></svg>';

export function deliveryMapIcon(kind: "courier" | "finish") {
  return {
    html: kind === "courier" ? courier : finish,
    className: `mazetto-map-marker mazetto-map-marker--${kind}`,
    iconSize: [38, 42] as [number, number],
    iconAnchor: [19, 41] as [number, number],
  };
}
