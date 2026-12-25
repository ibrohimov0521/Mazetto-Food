import { Equals, IsInt, IsString, Max, MaxLength, Min, MinLength } from "class-validator";

export class OrderAccountingCorrectionDto {
  @IsInt()
  @Min(0)
  @Max(999_999_999)
  total!: number;

  @IsInt()
  @Min(0)
  @Max(999_999_999)
  actualCash!: number;

  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;

  @Equals(true)
  confirmRecordedCashError!: true;
}
