import { Body, Controller, HttpCode, Post, Req } from "@nestjs/common";
import { Public } from "../../common/decorators/public.decorator";
import { RequiresTenantFeature } from "../../common/decorators/tenant-feature.decorator";
import { requireTrustedTenantId } from "../../common/tenant/require-trusted-tenant";
import type { AuthenticatedRequest } from "../../common/types/authenticated-user";
import { TelegramMiniAppService } from "./telegram-mini-app.service";

@Public()
@RequiresTenantFeature("TELEGRAM_ORDERS")
@Controller("telegram/mini-app")
export class TelegramMiniAppController {
  constructor(private readonly miniApp: TelegramMiniAppService) {}

  @Post("menu")
  @HttpCode(200)
  menu(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.miniApp.menu(
      body,
      requireTrustedTenantId(request.tenantContext),
    );
  }

  @Post("cart")
  @HttpCode(200)
  add(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.miniApp.addFromWeb(
      body,
      requireTrustedTenantId(request.tenantContext),
    );
  }
}
