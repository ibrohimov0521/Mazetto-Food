import { IsOptional, IsString, Matches, MinLength } from "class-validator";

export class LoginDto {
  @IsString()
  identifier!: string;

  @IsString()
  @MinLength(8)
  password!: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{10}\.[a-f0-9]{64}$/)
  sessionTakeoverToken?: string;
}
