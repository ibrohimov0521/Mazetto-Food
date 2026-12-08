import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, Max, Min } from "class-validator";
import { attendanceActions, type AttendanceAction } from "./attendance-policy";

export class AddAttendanceEventDto {
  @IsIn(attendanceActions)
  action!: AttendanceAction;
}

export class AttendanceHistoryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  before?: number;
}
