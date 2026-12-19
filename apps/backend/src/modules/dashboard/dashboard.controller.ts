import { Controller, Get, Header, Query } from "@nestjs/common";
import { IsOptional, IsString, MaxLength } from "class-validator";
import { PERMISSIONS } from "../../common/auth/permissions";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Permissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { DashboardService } from "./dashboard.service";

class DashboardOperationsQuery {
  @IsOptional()
  @IsString()
  @MaxLength(128)
  branchId?: string;
}

@Controller("dashboard")
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get("operations")
  @Header("Cache-Control", "private, no-store")
  @Permissions(PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.ADMIN_ACCESS)
  getOperations(@CurrentUser() user: AuthenticatedUser, @Query() query: DashboardOperationsQuery) {
    return this.dashboardService.getOperations(user, query.branchId);
  }

  @Get("summary")
  @Permissions(PERMISSIONS.DASHBOARD_VIEW)
  getSummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query("branchId") branchId?: string,
  ) {
    return this.dashboardService.getSummary(user, branchId);
  }
}
