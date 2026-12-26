import { Body, Controller, Get, Header, Headers, Param, Patch, Post, Query } from "@nestjs/common";
import { PERMISSIONS } from "../../common/auth/permissions";
import { CorrelationId } from "../../common/decorators/correlation-id.decorator";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from "class-validator";
import { shortageKinds, type ShortageInput } from "./shift-shortage-resolution";
import { varianceDecisions } from "./handover-variance-review";
import { Permissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { ListShiftsDto } from "./dto/list-shifts.dto";
import {
  CloseShiftDto,
  CreateCashTransactionDto,
  ForceCloseShiftDto,
  ForceCashHandoverDto,
  OpenShiftDto,
} from "./dto/shift.dto";
import { ShiftsService } from "./shifts.service";

class HandoverVarianceReviewDto {
  @IsString()
  @MaxLength(100)
  branchId!: string;

  @IsIn(varianceDecisions)
  decision!: (typeof varianceDecisions)[number];

  @IsString()
  @MaxLength(500)
  reason!: string;
}

class ShiftShortageDto implements ShortageInput {
  @IsIn(shortageKinds) kind!: ShortageInput["kind"];
  @IsString() @MaxLength(13) amount!: string;
  @IsString() @MaxLength(500) reason!: string;
  @IsString() @MaxLength(100) requestKey!: string;
  @IsOptional() @IsString() @MaxLength(100) receivingShiftId?: string;
  @IsOptional() @IsBoolean() confirmCashReceived?: boolean;
}

class ShiftArchiveDto {
  @IsBoolean()
  archived!: boolean;

  @IsInt()
  @Min(0)
  expectedOrderCount!: number;
}

@Controller("shifts")
export class ShiftsController {
  constructor(private readonly shiftsService: ShiftsService) {}

  @Get()
  @Permissions(PERMISSIONS.SHIFT_VIEW_BRANCH)
  listShifts(
    @Query() query: ListShiftsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.shiftsService.listShifts(query, user);
  }

  @Get(":id/shortage")
  @Header("Cache-Control", "private, no-store")
  @Permissions(PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.SHIFT_VIEW_BRANCH, PERMISSIONS.CASH_HANDOVER_FORCE)
  getShortage(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.shiftsService.getShortage(id, user);
  }

  @Post(":id/shortage")
  @Header("Cache-Control", "private, no-store")
  @Permissions(PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.SHIFT_VIEW_BRANCH, PERMISSIONS.CASH_HANDOVER_FORCE)
  resolveShortage(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser, @Body() input: ShiftShortageDto) {
    return this.shiftsService.resolveShortage(id, user, input);
  }

  @Get(":id/archive")
  @Permissions(PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.SHIFT_VIEW_BRANCH, PERMISSIONS.ORDER_VIEW, PERMISSIONS.ORDER_UPDATE)
  previewArchive(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.shiftsService.previewArchive(id, user);
  }

  @Patch(":id/archive")
  @Permissions(PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.SHIFT_VIEW_BRANCH, PERMISSIONS.ORDER_VIEW, PERMISSIONS.ORDER_UPDATE)
  setArchived(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: ShiftArchiveDto,
  ) {
    return this.shiftsService.setArchived(id, user, input.archived, input.expectedOrderCount);
  }

  @Get(":id/timeline")
  @Permissions(PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.SHIFT_VIEW_BRANCH)
  getTimeline(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query("before") before?: string,
  ) {
    return this.shiftsService.getTimeline(id, user, before);
  }

  @Get("handover-variances")
  @Permissions(PERMISSIONS.SHIFT_VIEW_BRANCH, PERMISSIONS.CASH_HANDOVER_FORCE)
  listHandoverVariances(
    @Query("branchId") branchId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.shiftsService.listHandoverVariances(user, branchId);
  }

  @Post("handover-variances/:id/review")
  @Permissions(PERMISSIONS.SHIFT_VIEW_BRANCH, PERMISSIONS.CASH_HANDOVER_FORCE)
  reviewHandoverVariance(
    @Param("id") id: string,
    @Body() input: HandoverVarianceReviewDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.shiftsService.reviewHandoverVariance(user, id, input);
  }

  @Post("open")
  @Permissions(PERMISSIONS.SHIFT_OPEN)
  openShift(
    @Body() dto: OpenShiftDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @CorrelationId() correlationId: string,
  ) {
    return this.shiftsService.openShift(dto, user, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
      correlationId,
    });
  }

  @Post(":id/close")
  @Permissions(PERMISSIONS.SHIFT_CLOSE)
  closeShift(
    @Param("id") id: string,
    @Body() dto: CloseShiftDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @CorrelationId() correlationId: string,
  ) {
    return this.shiftsService.closeShift(id, dto, user, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
      correlationId,
    });
  }

  @Post(":id/force-close")
  @Permissions(PERMISSIONS.CASH_HANDOVER_FORCE)
  forceCloseShift(
    @Param("id") id: string,
    @Body() dto: ForceCloseShiftDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.shiftsService.forceCloseShift(id, dto, user);
  }

  @Post(":id/force-handover")
  @Permissions(PERMISSIONS.CASH_HANDOVER_FORCE)
  forceCashHandover(
    @Param("id") id: string,
    @Body() dto: ForceCashHandoverDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.shiftsService.forceCashHandover(id, dto, user);
  }

  @Post(":id/cash-transactions")
  @Permissions(PERMISSIONS.CASH_TRANSACTION_CREATE)
  createCashTransaction(
    @Param("id") id: string,
    @Body() dto: CreateCashTransactionDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @CorrelationId() correlationId: string,
  ) {
    return this.shiftsService.createCashTransaction(id, dto, user, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
      correlationId,
    });
  }
}
