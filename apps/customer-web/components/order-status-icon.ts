import { Bike, ChefHat, CircleCheck, CircleHelp, CircleX, PackageCheck, ReceiptText, ShoppingBag } from "lucide-react";
import { normalizeTrackingStatus } from "../lib/order-tracking";

export function orderStatusIcon(status: string, type: string) {
  switch (normalizeTrackingStatus(status, type)) {
    case "NEW": return ReceiptText;
    case "PREPARING": return ChefHat;
    case "READY": return PackageCheck;
    case "SERVED": return Bike;
    case "COMPLETED": return type === "DELIVERY" ? CircleCheck : ShoppingBag;
    case "CANCELLED": return CircleX;
    default: return CircleHelp;
  }
}
