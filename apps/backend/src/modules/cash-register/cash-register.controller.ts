import { Body, Controller, Get, Headers, Param, Post, Query } from "@nestjs/common";
import { PERMISSIONS } from "../../common/auth/permissions";
import { CorrelationId } from "../../common/decorators/correlation-id.decorator";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import {
  Permissions,
  PermissionsAny,
} from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import {
  AcceptCashTransferDto,
  CloseShiftDto,
  CreateCashTransactionDto,
  CreateCashTransferDto,
  OpenShiftDto,
} from "../shifts/dto/shift.dto";
import { CashRegisterService } from "./cash-register.service";

@Controller("cash-register")
export class CashRegisterController {
  constructor(private readonly cashRegisterService: CashRegisterService) {}

  @Get("shift")
  @Permissions(PERMISSIONS.SHIFT_VIEW_OWN)
  getCurrentShift(@CurrentUser() user: AuthenticatedUser) {
    return this.cashRegisterService.getCurrentShift(user);
  }

  @Get("shift/orders")
  @Permissions(PERMISSIONS.SHIFT_VIEW_OWN)
  getCurrentShiftOrders(
    @Query()
    query: {
      status?: string;
      search?: string;
      limit?: string;
      offset?: string;
    },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.cashRegisterService.getCurrentShiftOrders(query, user);
  }

  @Get("shifts")
  @Permissions(PERMISSIONS.SHIFT_VIEW_OWN)
  listOwnShifts(
    @Query() query: { limit?: string; offset?: string },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.cashRegisterService.listOwnShifts(query, user);
  }

  @Get("shifts/:id")
  @PermissionsAny(PERMISSIONS.SHIFT_VIEW_OWN, PERMISSIONS.SHIFT_VIEW_BRANCH)
  getShiftHistoryDetail(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.cashRegisterService.getShiftHistoryDetail(id, user);
  }

  @Get("shift/:id/product-sales")
  @PermissionsAny(PERMISSIONS.SHIFT_VIEW_OWN, PERMISSIONS.SHIFT_VIEW_BRANCH)
  getShiftProductSales(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.cashRegisterService.getShiftProductSales(id, user);
  }

  @Get("shift/:id/orders")
  @PermissionsAny(PERMISSIONS.SHIFT_VIEW_OWN, PERMISSIONS.SHIFT_VIEW_BRANCH)
  getShiftOrders(
    @Param("id") id: string,
    @Query()
    query: { status?: string; search?: string; sort?: string; paymentMethod?: string; limit?: string; offset?: string },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.cashRegisterService.getShiftOrders(id, query, user);
  }

  @Get("courier-shift")
  @Permissions(PERMISSIONS.SHIFT_VIEW_OWN)
  getCourierShift(@CurrentUser() user: AuthenticatedUser) {
    return this.cashRegisterService.getCourierShift(user);
  }

  @Post("courier-shift/open")
  @Permissions(PERMISSIONS.SHIFT_OPEN)
  openCourierShift(
    @Body() dto: OpenShiftDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @CorrelationId() correlationId: string,
  ) {
    return this.cashRegisterService.openCourierShift(dto, user, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
      correlationId,
    });
  }

  @Post(["transfers", "courier-shift/transfers"])
  @Permissions(PERMISSIONS.CASH_TRANSACTION_CREATE)
  createCashTransfer(
    @Body() dto: CreateCashTransferDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @CorrelationId() correlationId: string,
  ) {
    return this.cashRegisterService.createCashTransfer(dto, user, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
      correlationId,
    });
  }

  @Get("transfers/receivers")
  @Permissions(PERMISSIONS.CASH_TRANSACTION_CREATE)
  listTransferReceivers(@CurrentUser() user: AuthenticatedUser) {
    return this.cashRegisterService.listTransferReceivers(user);
  }

  @Get("transfers/pending")
  @Permissions(PERMISSIONS.CASH_TRANSACTION_CREATE)
  listPendingTransfers(@CurrentUser() user: AuthenticatedUser) {
    return this.cashRegisterService.listPendingTransfers(user);
  }

  @Get("transfers/:id")
  @Permissions(PERMISSIONS.SHIFT_VIEW_OWN)
  getTransferDetail(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.cashRegisterService.getTransferDetail(id, user);
  }

  @Post("transfers/:id/accept")
  @Permissions(PERMISSIONS.CASH_TRANSACTION_CREATE)
  acceptTransfer(
    @Param("id") id: string,
    @Body() body: AcceptCashTransferDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @CorrelationId() correlationId: string,
  ) {
    return this.cashRegisterService.acceptTransfer(id, user, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
      correlationId,
      ...(body?.countedAmount !== undefined ? { countedAmount: body.countedAmount } : {}),
    });
  }

  @Post("transfers/:id/count-variance")
  @Permissions(PERMISSIONS.CASH_TRANSACTION_CREATE)
  recordTransferVariance(
    @Param("id") id: string,
    @Body() body: AcceptCashTransferDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @CorrelationId() correlationId: string,
  ) {
    return this.cashRegisterService.recordTransferVariance(id, user, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
      correlationId,
      ...(body?.countedAmount !== undefined ? { countedAmount: body.countedAmount } : {}),
    });
  }

  @Post("transfers/:id/reject")
  @Permissions(PERMISSIONS.CASH_TRANSACTION_CREATE)
  rejectTransfer(
    @Param("id") id: string,
    @Body() body: { reason?: string },
    @CurrentUser() user: AuthenticatedUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @CorrelationId() correlationId: string,
  ) {
    return this.cashRegisterService.rejectTransfer(id, body.reason, user, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
      correlationId,
    });
  }

  @Post("shift/open")
  @Permissions(PERMISSIONS.SHIFT_OPEN)
  openShift(
    @Body() dto: OpenShiftDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @CorrelationId() correlationId: string,
  ) {
    return this.cashRegisterService.openShift(dto, user, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
      correlationId,
    });
  }

  @Post("shift/:id/close")
  @Permissions(PERMISSIONS.SHIFT_CLOSE)
  closeShift(
    @Param("id") id: string,
    @Body() dto: CloseShiftDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @CorrelationId() correlationId: string,
  ) {
    return this.cashRegisterService.closeShift(id, dto, user, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
      correlationId,
    });
  }

  @Get("shift/:id/transactions")
  @Permissions(PERMISSIONS.SHIFT_VIEW_OWN)
  getTransactions(
    @Param("id") id: string,
    @Query() query: { limit?: string; offset?: string },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.cashRegisterService.getTransactions(id, query, user);
  }

  @Post("shift/:id/transactions")
  @Permissions(PERMISSIONS.CASH_TRANSACTION_CREATE)
  createTransaction(
    @Param("id") id: string,
    @Body() dto: CreateCashTransactionDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @CorrelationId() correlationId: string,
  ) {
    return this.cashRegisterService.createCashTransaction(id, dto, user, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
      correlationId,
    });
  }
}
