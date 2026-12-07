import { IsNumber, IsOptional, IsUUID, Max, Min } from "class-validator";

export class UpdateCourierLocationDto {
  @IsUUID("4")
  sessionId!: string;

  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude!: number;

  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude!: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100000)
  accuracyMeters?: number;
}
