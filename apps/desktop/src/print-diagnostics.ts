export type PrintPhase =
  | "claimRequest"
  | "dispatchMarkerRequest"
  | "completeRequest"
  | "windowsQueueLookup"
  | "windowsDocumentLayout"
  | "windowsDriverCallback";

type Sample = { durationMs: number; ok: boolean };
type Summary = {
  samples: number;
  failures: number;
  successP50Ms: number | null;
  successP90Ms: number | null;
  maxMs: number;
};
const MAX_SAMPLES_PER_PHASE = 48;

/** In-memory, bounded aggregate timings only: never store job/customer/printer IDs. */
export class PrintDiagnostics {
  private readonly phases = new Map<PrintPhase, Sample[]>();

  constructor(private readonly now = () => performance.now()) {}

  async measure<T>(phase: PrintPhase, run: () => Promise<T>): Promise<T> {
    const startedAt = this.now();
    let ok = false;
    try {
      const result = await run();
      ok = true;
      return result;
    } finally {
      const samples = this.phases.get(phase) ?? [];
      if (samples.length >= MAX_SAMPLES_PER_PHASE) samples.shift();
      samples.push({ durationMs: Math.max(0, Math.round(this.now() - startedAt)), ok });
      this.phases.set(phase, samples);
    }
  }

  snapshot(): Partial<Record<PrintPhase, Summary>> {
    return Object.fromEntries([...this.phases].map(([phase, values]) => {
      const success = values.filter(({ ok }) => ok).map(({ durationMs }) => durationMs).sort((a, b) => a - b);
      const percentile = (fraction: number) => success[Math.ceil(success.length * fraction) - 1] ?? null;
      return [phase, {
        samples: values.length,
        failures: values.length - success.length,
        successP50Ms: percentile(0.5),
        successP90Ms: percentile(0.9),
        maxMs: Math.max(...values.map(({ durationMs }) => durationMs)),
      }];
    }));
  }
}
