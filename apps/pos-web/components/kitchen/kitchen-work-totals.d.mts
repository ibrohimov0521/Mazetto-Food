import type { KitchenTicket } from "./kitchen-types";

export function kitchenWorkTotals(tickets: readonly KitchenTicket[]): {
  key: string;
  thousandths: number;
  product: string;
  variant: string;
  modifiers: string;
  note: string;
  branch: string;
  station: NonNullable<KitchenTicket["items"][number]["stationRouting"]>;
  printer: string;
}[];
