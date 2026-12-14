import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";

export class ShiftArchiveQueryDto {
  @IsOptional()
  @IsIn(["visible", "archived"])
  adminArchive?: "visible" | "archived";
}

export class ArchiveClosedShiftsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  branchId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(128, { each: true })
  shiftIds!: string[];

  @IsBoolean()
  archived!: boolean;
}
