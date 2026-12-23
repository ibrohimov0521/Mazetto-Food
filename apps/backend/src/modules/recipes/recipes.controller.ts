import { Body, Controller, Get, Param, Put } from "@nestjs/common";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PERMISSIONS } from "../../common/auth/permissions";
import { Permissions } from "../../common/decorators/permissions.decorator";
import { RequiresTenantFeature } from "../../common/decorators/tenant-feature.decorator";
import { UpsertRecipeDto } from "./dto/recipe.dto";
import { RecipesService } from "./recipes.service";

@RequiresTenantFeature("INVENTORY")
@Controller("recipes")
export class RecipesController {
  constructor(private readonly recipesService: RecipesService) {}

  @Get()
  @Permissions(PERMISSIONS.INVENTORY_VIEW)
  listRecipes(@CurrentUser() user: AuthenticatedUser) {
    return this.recipesService.listRecipes(user);
  }

  @Get("variants/:variantId")
  @Permissions(PERMISSIONS.INVENTORY_VIEW)
  getRecipeByVariant(@Param("variantId") variantId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.recipesService.getRecipeByVariant(variantId, user);
  }

  @Put()
  @Permissions(PERMISSIONS.RECIPE_MANAGE)
  upsertRecipe(@Body() dto: UpsertRecipeDto, @CurrentUser() user: AuthenticatedUser) {
    return this.recipesService.upsertRecipe(dto, user);
  }
}
