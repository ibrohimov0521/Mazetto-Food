import { Body, Controller, Header, HttpCode, Post } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { IsString, Length } from "class-validator";
import { PERMISSIONS } from "../../common/auth/permissions";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Permissions, PermissionsAny } from "../../common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { AdminSearchService, SEARCH_PERMISSIONS } from "./admin-search.service";

class AdminSearchQuery {
  @IsString()
  @Length(2, 64)
  query!: string;
}

@Controller("admin-search")
export class AdminSearchController {
  constructor(private readonly service: AdminSearchService) {}

  // Read-only POST keeps names and phone queries out of proxy access URLs.
  @Post()
  @HttpCode(200)
  @Permissions(PERMISSIONS.ADMIN_ACCESS)
  @PermissionsAny(...SEARCH_PERMISSIONS)
  @Throttle({ default: { limit: 90, ttl: 60_000 } })
  @Header("Cache-Control", "private, no-store")
  search(@Body() dto: AdminSearchQuery, @CurrentUser() actor: AuthenticatedUser) {
    return this.service.search(dto.query, actor);
  }
}
