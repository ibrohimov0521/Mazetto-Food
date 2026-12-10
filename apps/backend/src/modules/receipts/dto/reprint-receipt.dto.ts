import { IsIn, ValidateIf } from "class-validator";
import type { ReceiptReprintTarget } from "../receipt-writer";

export class ReprintReceiptDto {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsIn(["KITCHEN", "RECEIPT"])
  target?: ReceiptReprintTarget;
}
