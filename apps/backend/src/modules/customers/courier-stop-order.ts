// Vertex 0 is the courier. Every other vertex is an assigned delivery.
export const MAX_COURIER_STOPS = 10;

export type CourierStopPlan = {
  stops: { index: number; distanceMeters: number; arrivalSeconds: number }[];
  totalSeconds: number;
  totalDistanceMeters: number;
};

type Cost = { seconds: number; meters: number; path: number[] };
const measure = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;
const better = (a: Cost, b?: Cost): boolean => {
  if (!b || a.seconds !== b.seconds) return !b || a.seconds < b.seconds;
  if (a.meters !== b.meters) return a.meters < b.meters;
  return a.path.some((stop, i) =>
    stop < b.path[i]! && a.path.slice(0, i).every((value, j) => value === b.path[j]));
};

export function optimizeCourierStops(
  durations: unknown,
  distances: unknown,
  stopCount: number,
  handoffSeconds = 60,
): CourierStopPlan | null {
  if (!Number.isInteger(stopCount) || stopCount < 1 || stopCount > MAX_COURIER_STOPS ||
      !measure(handoffSeconds) || handoffSeconds > 600) return null;
  const size = stopCount + 1;
  const validMatrix = (matrix: unknown): matrix is (number | null)[][] =>
    Array.isArray(matrix) && matrix.length === size && matrix.every((row) =>
      Array.isArray(row) && row.length === size && row.every((v) => v === null || measure(v)));
  if (!validMatrix(durations) || !validMatrix(distances)) return null;

  const limit = 1 << stopCount;
  const states: (Cost | undefined)[][] = Array.from({length: limit}, () => []);
  states[0]![0] = { seconds: 0, meters: 0, path: [] };
  for (let mask = 0; mask < limit; mask++) {
    for (let from = 0; from < size; from++) {
      const prior = states[mask]![from];
      if (!prior) continue;
      for (let to = 1; to < size; to++) {
        const bit = 1 << (to - 1);
        if (mask & bit) continue;
        const time = durations[from]![to];
        const distance = distances[from]![to];
        if (!measure(time) || !measure(distance)) continue;
        const next: Cost = {
          seconds: prior.seconds + time + (from ? handoffSeconds : 0),
          meters: prior.meters + distance, path: [...prior.path, to],
        };
        if (better(next, states[mask | bit]![to])) states[mask | bit]![to] = next;
      }
    }
  }
  let best: Cost | undefined;
  for (const choice of states[limit - 1]!)
    if (choice && better(choice, best)) best = choice;
  if (!best) return null;

  let from = 0, seconds = 0, meters = 0;
  const stops = best.path.map((index) => {
    seconds += durations[from]![index]! + (from ? handoffSeconds : 0);
    meters += distances[from]![index]!;
    from = index;
    return { index, distanceMeters: meters, arrivalSeconds: seconds };
  });
  return { stops, totalSeconds: best.seconds, totalDistanceMeters: best.meters };
}
