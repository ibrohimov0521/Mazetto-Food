import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { PERMISSIONS } from "../../common/auth/permissions";
import { Permissions } from "../../common/decorators/permissions.decorator";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { ListMenuDto } from "./dto/list-menu.dto";
import {
  CreateCategoryDto,
  CreateModifierDto,
  CreateProductDto,
  MiniCategoryDto,
  UpdateCategoryDto,
  UpdateModifierDto,
  UpdateProductDto,
  QuickEditProductDto,
} from "./dto/menu-management.dto";
import { MenuService } from "./menu.service";

@Controller("menu")
export class MenuController {
  constructor(private readonly menuService: MenuService) {}

  @Get("categories")
  @Permissions(PERMISSIONS.MENU_VIEW)
  listCategories(@Query() query: ListMenuDto) {
    return this.menuService.listCategories(query);
  }

  @Post("categories")
  @Permissions(PERMISSIONS.MENU_CREATE)
  createCategory(@Body() dto: CreateCategoryDto) {
    return this.menuService.createCategory(dto);
  }

  @Patch("categories/:id")
  @Permissions(PERMISSIONS.MENU_EDIT)
  updateCategory(@Param("id") id: string, @Body() dto: UpdateCategoryDto) {
    return this.menuService.updateCategory(id, dto);
  }

  @Delete("categories/bulk/permanent")
  @Permissions(PERMISSIONS.MENU_DELETE)
  permanentlyDeleteCategories(
    @Body() dto: { ids: string[] },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.menuService.permanentlyDeleteCategories(dto.ids, user);
  }

  @Delete("categories/:id")
  @Permissions(PERMISSIONS.MENU_DELETE)
  deleteCategory(@Param("id") id: string) {
    return this.menuService.deleteCategory(id);
  }

  @Post("categories/:categoryId/mini-categories")
  @Permissions(PERMISSIONS.MENU_CREATE)
  createMiniCategory(@Param("categoryId") categoryId: string, @Body() dto: MiniCategoryDto) {
    return this.menuService.createMiniCategory(categoryId, dto);
  }

  @Patch("categories/:categoryId/mini-categories/:id")
  @Permissions(PERMISSIONS.MENU_EDIT)
  updateMiniCategory(
    @Param("categoryId") categoryId: string,
    @Param("id") id: string,
    @Body() dto: MiniCategoryDto,
  ) {
    return this.menuService.updateMiniCategory(categoryId, id, dto);
  }

  @Delete("categories/:categoryId/mini-categories/:id")
  @Permissions(PERMISSIONS.MENU_DELETE)
  deleteMiniCategory(
    @Param("categoryId") categoryId: string,
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.menuService.deleteMiniCategory(categoryId, id, user);
  }

  @Get("products")
  @Permissions(PERMISSIONS.MENU_VIEW)
  listProducts(@Query() query: ListMenuDto) {
    return this.menuService.listProducts(query);
  }

  @Get("products/:id")
  @Permissions(PERMISSIONS.MENU_VIEW)
  getProduct(@Param("id") id: string) {
    return this.menuService.getProduct(id);
  }

  @Post("products")
  @Permissions(PERMISSIONS.MENU_CREATE)
  createProduct(@Body() dto: CreateProductDto) {
    return this.menuService.createProduct(dto);
  }

  @Patch("products/:id/quick-edit")
  @Permissions(PERMISSIONS.MENU_EDIT)
  quickEditProduct(@Param("id") id: string, @Body() dto: QuickEditProductDto, @CurrentUser() user: AuthenticatedUser) {
    return this.menuService.quickEditProduct(id, dto, user);
  }

  @Patch("products/:id")
  @Permissions(PERMISSIONS.MENU_EDIT)
  updateProduct(
    @Param("id") id: string,
    @Body() dto: UpdateProductDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.menuService.updateProduct(id, dto, user);
  }

  @Delete("products/bulk/permanent")
  @Permissions(PERMISSIONS.MENU_DELETE)
  permanentlyDeleteProducts(
    @Body() dto: { ids: string[]; expectedVersions?: Record<string, string> },
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.menuService.permanentlyDeleteProducts(dto.ids, user, dto.expectedVersions);
  }

  @Delete("products/:id")
  @Permissions(PERMISSIONS.MENU_DELETE)
  deleteProduct(
    @Param("id") id: string,
    @Query("expectedUpdatedAt") expectedUpdatedAt: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.menuService.deleteProduct(id, user, expectedUpdatedAt);
  }

  @Patch("products/:id/restore")
  @Permissions(PERMISSIONS.MENU_DELETE)
  restoreProduct(
    @Param("id") id: string,
    @Query("expectedUpdatedAt") expectedUpdatedAt: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.menuService.restoreProduct(id, user, expectedUpdatedAt);
  }

  @Delete("products/:id/permanent")
  @Permissions(PERMISSIONS.MENU_DELETE)
  permanentlyDeleteProduct(
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.menuService.permanentlyDeleteProduct(id, user);
  }

  @Get("modifiers")
  @Permissions(PERMISSIONS.MENU_VIEW)
  listModifiers(@Query("includeInactive") includeInactive?: string) {
    return this.menuService.listModifiers(includeInactive === "true");
  }

  @Post("modifiers")
  @Permissions(PERMISSIONS.MENU_CREATE)
  createModifier(@Body() dto: CreateModifierDto) {
    return this.menuService.createModifier(dto);
  }

  @Delete("modifiers/bulk/permanent")
  @Permissions(PERMISSIONS.MENU_DELETE)
  permanentlyDeleteModifiers(@Body() dto: { ids: string[] }) {
    return this.menuService.permanentlyDeleteModifiers(dto.ids);
  }

  @Patch("modifiers/:id")
  @Permissions(PERMISSIONS.MENU_EDIT)
  updateModifier(@Param("id") id: string, @Body() dto: UpdateModifierDto) {
    return this.menuService.updateModifier(id, dto);
  }
}
