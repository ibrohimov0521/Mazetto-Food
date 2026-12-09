import { IsBoolean, IsString, Length, Matches, ValidateIf } from "class-validator";

export class TvPairingClaimDto {
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  pairingToken!: string;
}

export class TvDevicePairDto {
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

export class TvDevicePatchDto {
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

export class TvSettingsPatchDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  telegram?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  web?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  pos?: boolean;
}
