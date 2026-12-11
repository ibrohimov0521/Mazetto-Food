import { OrderSource, OrderType } from "@prisma/client";
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsEnum, IsString, Length, Matches, ValidateIf,
} from "class-validator";

class TvDeviceFiltersDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(3)
  @ArrayUnique()
  @IsEnum(OrderSource, { each: true })
  displaySources?: OrderSource[];

  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(3)
  @ArrayUnique()
  @IsEnum(OrderType, { each: true })
  displayTypes?: OrderType[];

  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(3)
  @ArrayUnique()
  @IsEnum(OrderType, { each: true })
  announceTypes?: OrderType[];
}

export class TvPairingClaimDto {
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  pairingToken!: string;
}

export class TvDevicePairDto extends TvDeviceFiltersDto {
  @Matches(/^\d{6}$/)
  code!: string;

  @IsString()
  @Length(1, 96)
  branchId!: string;

  @IsString()
  @Length(1, 80)
  name!: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  soundEnabled?: boolean;
}

export class TvDevicePatchDto extends TvDeviceFiltersDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Length(1, 96)
  branchId?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Length(1, 80)
  name?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  soundEnabled?: boolean;
}
