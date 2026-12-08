import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Post,
  Query,
} from "@nestjs/common";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { AddAttendanceEventDto, AttendanceHistoryDto } from "./attendance.dto";
import { AttendanceService } from "./attendance.service";

@Controller("attendance/me")
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  history(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: AttendanceHistoryDto,
  ) {
    return this.attendance.history(user, query.before);
  }

  @Post("events")
  @Header("Cache-Control", "private, no-store")
  record(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AddAttendanceEventDto,
    @Headers("idempotency-key") key: string | undefined,
  ) {
    return this.attendance.record(user, dto.action, key);
  }
}
