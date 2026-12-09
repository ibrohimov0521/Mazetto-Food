import { CashTransactionType, ShiftType } from "@prisma/client";
import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from "class-validator";

export class OpenShiftDto {
  @IsOptional()
  @IsString()
  branchId?: string;

  @IsOptional()
  @IsString()
  employeeId?: string;

  @IsOptional()
  @IsString()
  deviceId?: string;

  @IsOptional()
  @IsEnum(ShiftType)
  type?: ShiftType;

  @IsNumber()
  @Min(0)
  openingBalance!: number;
}

export class CloseShiftDto {
  @IsNumber()
  @Min(0)
  closingBalance!: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  varianceNote?: string;
}

export class ForceCloseShiftDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  closingBalance?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CreateCashTransactionDto {
  @IsEnum(CashTransactionType)
  type!: CashTransactionType;

  @IsNumber()
  @IsPositive()
  amount!: number;

  @IsOptional()
  @IsString()
  orderId?: string;

  @IsOptional()
  @IsString()
  paymentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AcceptCashTransferDto {
  // Optional until the legacy deployed clients have been upgraded.
  @ValidateIf((_object: AcceptCashTransferDto, value: unknown) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9_999_999_999.99)
  countedAmount?: number;
}

export class CreateCashTransferDto {
  @IsNumber()
  @IsPositive()
  amount!: number;

  @IsString()
  toShiftId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ForceCashHandoverDto {
  @IsString()
  toShiftId!: string;

  @IsOptional()
  @IsNumber()
  @IsPositive()
  amount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
