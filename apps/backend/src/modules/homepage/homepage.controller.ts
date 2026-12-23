import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseEnumPipe,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { PERMISSIONS } from "../../common/auth/permissions";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { Permissions } from "../../common/decorators/permissions.decorator";
import { Public } from "../../common/decorators/public.decorator";
import { RequiresTenantFeature } from "../../common/decorators/tenant-feature.decorator";
import {
  HomepageHeroSlideDto,
  HomepageSection,
  UpdateHomepageSectionDto,
  PromotionDto,
  UpdateHomepageHeroSlideDto,
  UpdatePromotionDto,
} from "./dto/homepage.dto";
import { HomepageService } from "./homepage.service";
import { requireTrustedTenantId } from "../../common/tenant/require-trusted-tenant";
import type { CustomerAuthenticatedRequest } from "../../common/types/authenticated-customer";

@RequiresTenantFeature("CUSTOMER_WEB")
@Controller("customer/home")
export class CustomerHomepageController {
  constructor(private readonly homepageService: HomepageService) {}

  @Public()
  @Get()
  getHome(@Req() request: CustomerAuthenticatedRequest, @Query("branchId") branchId?: string) {
    return this.homepageService.getCustomerHome(branchId, requireTrustedTenantId(request.tenantContext));
  }
}

@Controller("homepage")
export class HomepageAdminController {
  constructor(private readonly homepageService: HomepageService) {}

  @Get("sections")
  @Permissions(PERMISSIONS.HOMEPAGE_MANAGE)
  getSections(@CurrentUser() user: AuthenticatedUser) {
    return this.homepageService.getSections(user);
  }

  @Patch("sections/:section")
  @Permissions(PERMISSIONS.HOMEPAGE_MANAGE)
  updateSection(
    @Param("section", new ParseEnumPipe(HomepageSection))
    section: HomepageSection,
    @Body() dto: UpdateHomepageSectionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.homepageService.updateSection(section, dto.ids, user);
  }

  @Get("hero-slides")
  @Permissions(PERMISSIONS.HOMEPAGE_MANAGE)
  listHeroSlides(@CurrentUser() user: AuthenticatedUser) {
    return this.homepageService.listHeroSlides(user);
  }

  @Post("hero-slides")
  @Permissions(PERMISSIONS.HOMEPAGE_MANAGE)
  createHeroSlide(@Body() dto: HomepageHeroSlideDto, @CurrentUser() user: AuthenticatedUser) {
    return this.homepageService.createHeroSlide(dto, user);
  }

  @Patch("hero-slides/:id")
  @Permissions(PERMISSIONS.HOMEPAGE_MANAGE)
  updateHeroSlide(@Param("id") id: string,
    @Body() dto: UpdateHomepageHeroSlideDto, @CurrentUser() user: AuthenticatedUser) {
    return this.homepageService.updateHeroSlide(id, dto, user);
  }

  @Delete("hero-slides/bulk")
  @Permissions(PERMISSIONS.HOMEPAGE_MANAGE)
  deleteHeroSlidesBulk(@Body() dto: { ids: string[] }, @CurrentUser() user: AuthenticatedUser) {
    return this.homepageService.deleteHeroSlidesBulk(dto.ids, user);
  }

  @Delete("hero-slides/:id")
  @Permissions(PERMISSIONS.HOMEPAGE_MANAGE)
  deleteHeroSlide(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.homepageService.deleteHeroSlide(id, user);
  }

  @Get("promotions")
  @Permissions(PERMISSIONS.HOMEPAGE_MANAGE)
  listPromotions(@CurrentUser() user: AuthenticatedUser) {
    return this.homepageService.listPromotions(user);
  }

  @Post("promotions")
  @Permissions(PERMISSIONS.HOMEPAGE_MANAGE)
  createPromotion(@Body() dto: PromotionDto, @CurrentUser() user: AuthenticatedUser) {
    return this.homepageService.createPromotion(dto, user);
  }

  @Patch("promotions/:id")
  @Permissions(PERMISSIONS.HOMEPAGE_MANAGE)
  updatePromotion(@Param("id") id: string, @Body() dto: UpdatePromotionDto, @CurrentUser() user: AuthenticatedUser) {
    return this.homepageService.updatePromotion(id, dto, user);
  }

  @Delete("promotions/bulk")
  @Permissions(PERMISSIONS.HOMEPAGE_MANAGE)
  deletePromotionsBulk(@Body() dto: { ids: string[] }, @CurrentUser() user: AuthenticatedUser) {
    return this.homepageService.deletePromotionsBulk(dto.ids, user);
  }

  @Delete("promotions/:id")
  @Permissions(PERMISSIONS.HOMEPAGE_MANAGE)
  deletePromotion(@Param("id") id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.homepageService.deletePromotion(id, user);
  }
}
