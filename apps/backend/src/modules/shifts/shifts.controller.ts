import { Body, Controller, Get, Headers, Param, Patch, Post, Query } from "@nestjs/common";
import { PERMISSIONS } from "../../common/auth/permissions";
import { CorrelationId } from "../../common/decorators/correlation-id.decorator";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { IsIn, IsString, MaxLength } from "class-validator";
import { varianceDecisions } from "./handover-variance-review";
import { Permissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { ArchiveClosedShiftsDto } from "./dto/shift-archive.dto";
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

  @Patch("bulk/archive")
  @Permissions(PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.SHIFT_VIEW_BRANCH)
  setClosedShiftsArchived(
    @Body() dto: ArchiveClosedShiftsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.shiftsService.setClosedShiftsArchived(dto, user);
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
