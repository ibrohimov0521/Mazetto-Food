import { BadRequestException, Body, Controller, Delete, Get, Headers, Param, Patch, Post, Query } from "@nestjs/common";
import { PERMISSIONS } from "../../common/auth/permissions";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { normalizeIdempotencyKey } from "../../common/idempotency/idempotency-key";
import { Permissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { ListReceiptsDto } from "./dto/list-receipts.dto";
import { CancelPrintJobsDto, ClaimPrintJobDto, CompletePrintJobDto, FailPrintJobDto, ListPrintJobsDto } from "./dto/print-job.dto";
import { ReceiptArchiveDto } from "./dto/receipt-archive.dto";
import { ReprintReceiptDto } from "./dto/reprint-receipt.dto";
import { ReceiptsService } from "./receipts.service";

@Controller("receipts")
export class ReceiptsController {
  constructor(private readonly receiptsService: ReceiptsService) {}

  @Get()
  @Permissions(PERMISSIONS.RECEIPT_VIEW)
  listReceipts(
    @Query() query: ListReceiptsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.receiptsService.listReceipts(query, user);
  }

  @Get("order/:orderId")
  @Permissions(PERMISSIONS.RECEIPT_VIEW)
  getReceiptByOrder(
    @Param("orderId") orderId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.receiptsService.getReceiptByOrder(orderId, user);
  }

  @Get("print-jobs")
  @Permissions(PERMISSIONS.RECEIPT_VIEW)
  listPrintJobs(@Query() query: ListPrintJobsDto, @CurrentUser() user: AuthenticatedUser) {
    return this.receiptsService.listPrintJobs(query, user);
  }
  @Get("print-jobs/error-count")
  @Permissions(PERMISSIONS.RECEIPT_VIEW)
  getPrintJobErrorCount(@Query() query: ListPrintJobsDto, @CurrentUser() user: AuthenticatedUser) {
    return this.receiptsService.getPrintJobErrorCount(query.branchId, user);
  }

  @Post("print-jobs/cancel")
  @Permissions(PERMISSIONS.RECEIPT_PRINT)
  cancelPrintJobs(@Body() body: CancelPrintJobsDto, @CurrentUser() user: AuthenticatedUser) {
    return this.receiptsService.cancelPrintJobs(body.ids, user);
  }

  @Post("print-jobs/claim")
  @Permissions(PERMISSIONS.RECEIPT_PRINT)
  claimPrintJob(
    @Query("branchId") branchId: string | undefined,
    @Body() body: ClaimPrintJobDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers("x-mazetto-device-id") deviceId: string | undefined,
    @Headers("x-mazetto-targeted-reprint") targetedReprint: string | undefined,
    @Headers("x-mazetto-order-slip") orderSlip: string | undefined,
  ) {
    return this.receiptsService.claimPrintJob(
      branchId,
      body.agentId,
      user,
      body.printerIds,
      body.acceptUnassigned,
      body.unassignedRoutes,
      deviceId,
      targetedReprint === "1",
      orderSlip === "1",
    );
  }

  @Post("print-jobs/:id/dispatching")
  @Permissions(PERMISSIONS.RECEIPT_PRINT)
  markPrintJobDispatching(
    @Param("id") id: string,
    @Body() body: CompletePrintJobDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.receiptsService.markPrintJobDispatching(id, body.leaseToken, user);
  }

  @Post("print-jobs/:id/complete")
  @Permissions(PERMISSIONS.RECEIPT_PRINT)
  completePrintJob(@Param("id") id: string, @Body() body: CompletePrintJobDto, @CurrentUser() user: AuthenticatedUser) {
    return this.receiptsService.completePrintJob(id, body.leaseToken, user);
  }

  @Post("print-jobs/:id/fail")
  @Permissions(PERMISSIONS.RECEIPT_PRINT)
  failPrintJob(@Param("id") id: string, @Body() body: FailPrintJobDto, @CurrentUser() user: AuthenticatedUser) {
    return this.receiptsService.failPrintJob(
      id,
      body.leaseToken,
      body.error || "Unknown printer failure",
      user,
      body.outcome,
    );
  }
  @Post("print-jobs/:id/retry")
  @Permissions(PERMISSIONS.RECEIPT_PRINT)
  retryPrintJob(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.receiptsService.retryPrintJob(id, user);
  }
  @Delete("bulk")
  @Permissions(PERMISSIONS.RECEIPT_PRINT)
  deleteReceipts(@Body() body: { ids: string[] }, @CurrentUser() user: AuthenticatedUser) {
    return this.receiptsService.deleteReceipts(body.ids, user);
  }
  @Patch("bulk/archive")
  @Permissions(PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.RECEIPT_VIEW, PERMISSIONS.RECEIPT_PRINT)
  setReceiptsArchived(@Body() body: ReceiptArchiveDto, @CurrentUser() user: AuthenticatedUser) {
    return this.receiptsService.setReceiptsArchived(body, user);
  }

  @Post(":id/reprint")
  @Permissions(PERMISSIONS.RECEIPT_PRINT)
  reprint(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ReprintReceiptDto,
    @Headers("idempotency-key") key: string | undefined,
  ) {
    if (body?.target !== undefined) {
      return this.receiptsService.reprintReceipt(id, user, body.target, normalizeIdempotencyKey(key));
    }
    if (key !== undefined) throw new BadRequestException("Qayta chop etish printerini tanlang.");
    return this.receiptsService.reprintReceipt(id, user);
  }

  @Get(":id")
  @Permissions(PERMISSIONS.RECEIPT_VIEW)
  getReceipt(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.receiptsService.getReceipt(id, user);
  }

  @Patch(":id/print")
  @Permissions(PERMISSIONS.RECEIPT_PRINT)
  markPrinted(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.receiptsService.markPrinted(id, user);
  }
}
