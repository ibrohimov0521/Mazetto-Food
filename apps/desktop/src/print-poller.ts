import { resolveOfflineCommand } from "./commands.js";

const POLL_INTERVAL_MS = 1_000;
const printProducingCommands = new Set([
  "pos.order.create",
  "payment.process",
  "table.order.create",
  "order.action",
  "order.items.update",
  "order.status.update",
]);

const explicitPrintRoutes = [
  /^\/api\/v1\/receipts\/[^/]+\/reprint$/,
  /^\/api\/v1\/receipts\/print-jobs\/[^/]+\/retry$/,
  /^\/api\/v1\/payments\/[^/]+\/refund$/,
];

export function canQueueServerPrintJobs(method: string, pathname: string): boolean {
  if (method === "POST" && explicitPrintRoutes.some((route) => route.test(pathname))) {
    return true;
  }
  const command = resolveOfflineCommand(method, pathname);
  return command !== null && printProducingCommands.has(command.commandType);
}

/** Coalesces write notifications while retaining polling for other terminals. */
export class PrintPoller {
  private timer: NodeJS.Timeout | null = null;
  private immediate = false;
  private running = false;
  private wakePending = false;
  private stopped = false;

  constructor(
    private readonly poll: () => Promise<void>,
    private readonly onError: (error: unknown) => void,
    private readonly intervalMs = POLL_INTERVAL_MS,
  ) {}

  wake(): void {
    if (this.stopped || this.immediate) return;
    if (this.running) {
      this.wakePending = true;
      return;
    }
    this.cancelTimer();
    this.schedule(0);
  }

  stop(): void {
    this.stopped = true;
    this.wakePending = false;
    this.cancelTimer();
  }

  private cancelTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(delayMs: number): void {
    this.immediate = delayMs === 0;
    this.timer = setTimeout(() => void this.run(), delayMs);
    this.timer.unref();
  }

  private async run(): Promise<void> {
    this.timer = null;
    this.immediate = false;
    this.running = true;
    const startedAt = performance.now();
    try {
      await this.poll();
    } catch (error) {
      this.onError(error);
    } finally {
      this.running = false;
      const wake = this.wakePending;
      this.wakePending = false;
      if (!this.stopped) {
        const delay = Math.max(0, this.intervalMs - (performance.now() - startedAt));
        this.schedule(wake ? 0 : delay);
      }
    }
  }
}
