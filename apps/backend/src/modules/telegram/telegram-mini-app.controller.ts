import {
  Body,
  Controller,
  HttpCode,
  Header,
  Post,
  Req,
  Param,
  NotFoundException,
} from "@nestjs/common";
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

  @Header("Cache-Control", "private, no-store")
  @Post("profile")
  @HttpCode(200)
  profile(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.miniApp.profile(body, requireTrustedTenantId(request.tenantContext));
  }

  @Header("Cache-Control", "private, no-store")
  @Post("profile/marketing")
  @HttpCode(200)
  marketing(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.miniApp.marketingPreference(body, requireTrustedTenantId(request.tenantContext));
  }

  @Post("cart")
  @HttpCode(200)
  add(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.miniApp.addFromWeb(
      body,
      requireTrustedTenantId(request.tenantContext),
    );
  }

  @Post("cart/view")
  @HttpCode(200)
  cart(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.miniApp.viewCart(
      body,
      requireTrustedTenantId(request.tenantContext),
    );
  }

  @Post("cart/quantity")
  @HttpCode(200)
  changeQuantity(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    return this.miniApp.changeQuantity(
      body,
      requireTrustedTenantId(request.tenantContext),
    );
  }

  @Header("Cache-Control", "private, no-store")
  @Post("checkout/:action")
  @HttpCode(200)
  checkout(
    @Param("action") action: string,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ) {
    if (
      action !== "options" &&
      action !== "quote" &&
      action !== "confirm" &&
      action !== "orders" &&
      action !== "order" &&
      action !== "tracking" &&
      action !== "address" &&
      action !== "active"
    )
      throw new NotFoundException();
    return this.miniApp.webCheckout(
      action,
      body,
      requireTrustedTenantId(request.tenantContext),
    );
  }
}
