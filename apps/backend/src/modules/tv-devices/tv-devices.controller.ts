import {
  Body, Controller, Delete, Get, Header, Headers, HttpCode, Param, Patch, Post, Req,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { PERMISSIONS } from "../../common/auth/permissions";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Permissions } from "../../common/decorators/permissions.decorator";
import { Public } from "../../common/decorators/public.decorator";
import { Roles } from "../../common/decorators/roles.decorator";
import { requireTrustedTenantId } from "../../common/tenant/require-trusted-tenant";
import type { AuthenticatedRequest, AuthenticatedUser } from "../../common/types/authenticated-user";
import { TvDevicePairDto, TvDevicePatchDto, TvPairingClaimDto, TvSettingsPatchDto } from "./tv-devices.dto";
import { TvDevicesService } from "./tv-devices.service";

@Controller("tv-devices")
export class TvDevicesController {
  constructor(private readonly service: TvDevicesService) {}

  @Public()
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @Header("Cache-Control", "no-store")
  @Post("pairing/start")
  start(@Req() request: AuthenticatedRequest) {
    return this.service.start(requireTrustedTenantId(request.tenantContext));
  }

  @Public()
  @Throttle({ default: { limit: 180, ttl: 60_000 } })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @Post("pairing/claim")
  claim(@Req() request: AuthenticatedRequest, @Body() dto: TvPairingClaimDto) {
    return this.service.claim(requireTrustedTenantId(request.tenantContext), dto.pairingToken);
  }

  @Public()
  @Header("Cache-Control", "no-store")
  @Get("board")
  board(@Req() request: AuthenticatedRequest, @Headers("authorization") authorization?: string) {
    return this.service.board(requireTrustedTenantId(request.tenantContext), authorization);
  }

  @Get("admin")
  @Permissions(PERMISSIONS.DEVICE_VIEW)
  @Header("Cache-Control", "no-store")
  list(@CurrentUser() actor: AuthenticatedUser) {
    return this.service.list(actor);
  }

  @Post("admin")
  @Permissions(PERMISSIONS.DEVICE_MANAGE)
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @Header("Cache-Control", "no-store")
  add(@CurrentUser() actor: AuthenticatedUser, @Body() dto: TvDevicePairDto) {
    return this.service.add(actor, dto);
  }

  @Get("admin/settings")
  @Roles("SUPER_ADMIN")
  @Permissions(PERMISSIONS.SETTING_MANAGE)
  @Header("Cache-Control", "no-store")
  getSettings(@CurrentUser() actor: AuthenticatedUser) {
    return this.service.settings(actor);
  }

  @Patch("admin/settings")
  @Roles("SUPER_ADMIN")
  @Permissions(PERMISSIONS.SETTING_MANAGE)
  @Header("Cache-Control", "no-store")
  setSettings(@CurrentUser() actor: AuthenticatedUser, @Body() dto: TvSettingsPatchDto) {
    return this.service.changeSettings(actor, dto);
  }

  @Patch("admin/:id")
  @Permissions(PERMISSIONS.DEVICE_MANAGE)
  @Header("Cache-Control", "no-store")
  update(@CurrentUser() actor: AuthenticatedUser, @Param("id") id: string, @Body() dto: TvDevicePatchDto) {
    return this.service.update(actor, id, dto);
  }

  @Delete("admin/:id")
  @Permissions(PERMISSIONS.DEVICE_MANAGE)
  @Header("Cache-Control", "no-store")
  revoke(@CurrentUser() actor: AuthenticatedUser, @Param("id") id: string) {
    return this.service.revoke(actor, id);
  }
}
