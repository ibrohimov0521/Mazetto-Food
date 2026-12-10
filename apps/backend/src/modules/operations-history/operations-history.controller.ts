import { Controller, Get, Header, Param } from "@nestjs/common";
import { PERMISSIONS } from "../../common/auth/permissions";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Permissions } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { OperationsHistoryService } from "./operations-history.service";

@Controller("operations-history")
export class OperationsHistoryController {
  constructor(private readonly service: OperationsHistoryService) {}

  @Get("orders/:id")
  @Permissions(PERMISSIONS.ADMIN_ACCESS, PERMISSIONS.ORDER_VIEW)
  @Header("Cache-Control", "private, no-store")
  order(@Param("id") id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.service.order(id, actor);
  }

  @Get("shifts/:id")
  @Permissions(
    PERMISSIONS.ADMIN_ACCESS,
    PERMISSIONS.SHIFT_VIEW_BRANCH,
    PERMISSIONS.AUDIT_VIEW,
  )
  @Header("Cache-Control", "private, no-store")
  shift(@Param("id") id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.service.shift(id, actor);
  }
}
