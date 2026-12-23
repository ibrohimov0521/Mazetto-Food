import { Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { resolveBranchScope } from "../../common/auth/access-scope";
import { resolveRestaurantTenantId, resolveSoleActiveTenantId } from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import type { UpsertRecipeDto } from "./dto/recipe.dto";

@Injectable()
export class RecipesService {
  constructor(private readonly prisma: PrismaService) {}

  async listRecipes(user?: AuthenticatedUser) {
    const tenantId = user ? await resolveRestaurantTenantId(this.prisma, user) : await resolveSoleActiveTenantId(this.prisma);
    return this.prisma.recipe.findMany({
      where: this.recipeTenantWhere(tenantId, user ? resolveBranchScope(user) : undefined),
      include: this.recipeInclude(),
      orderBy: { updatedAt: "desc" },
    });
  }

  async getRecipeByVariant(variantId: string, user?: AuthenticatedUser) {
    const tenantId = user ? await resolveRestaurantTenantId(this.prisma, user) : await resolveSoleActiveTenantId(this.prisma);
    const recipe = await this.prisma.recipe.findFirst({
      where: { variantId, ...this.recipeTenantWhere(tenantId, user ? resolveBranchScope(user) : undefined) },
      include: this.recipeInclude(),
    });

    if (!recipe) {
      throw new NotFoundException("Recipe not found");
    }

    return recipe;
  }

  async upsertRecipe(dto: UpsertRecipeDto, user?: AuthenticatedUser) {
    const tenantId = user ? await resolveRestaurantTenantId(this.prisma, user) : await resolveSoleActiveTenantId(this.prisma);
    return this.prisma.$transaction(async (tx) => {
      const variant = await tx.productVariant.findFirst({
        where: {
          id: dto.variantId,
          product: { is: this.tenantProductWhere(tenantId, user ? resolveBranchScope(user) : undefined) },
        },
        select: { id: true },
      });

      if (!variant) {
        throw new NotFoundException("Product variant not found");
      }

      const ingredientIds = [...new Set(dto.items.map(item => item.ingredientId))];
      if (ingredientIds.length) {
        const owned = await tx.ingredient.count({ where: { tenantId, id: { in: ingredientIds }, isActive: true } });
        if (owned !== ingredientIds.length) throw new NotFoundException("Active recipe ingredient not found");
      }

      const recipe = await tx.recipe.upsert({
        where: { variantId: dto.variantId },
        update: {},
        create: { variantId: dto.variantId },
      });

      await tx.recipeItem.deleteMany({ where: { recipeId: recipe.id } });
      await tx.recipeItem.createMany({
        data: dto.items.map((item) => ({
          recipeId: recipe.id,
          ingredientId: item.ingredientId,
          quantity: new Prisma.Decimal(item.quantity),
          unit: item.unit,
        })),
      });

      return tx.recipe.findUnique({
        where: { id: recipe.id },
        include: this.recipeInclude(),
      });
    });
  }

  private recipeTenantWhere(tenantId: string, branchId?: string | null): Prisma.RecipeWhereInput {
    return {
      variant: {
        is: { product: { is: this.tenantProductWhere(tenantId, branchId) } },
      },
    };
  }

  private tenantProductWhere(tenantId: string, branchId?: string | null): Prisma.ProductWhereInput {
    return {
      tenantId,
      OR: [{ branch: { tenantId, ...(branchId ? { id: branchId } : {}) } }, { branchId: null }],
    };
  }

  private recipeInclude() {
    return {
      variant: {
        include: {
          product: {
            select: { id: true, name: true, imageUrl: true },
          },
        },
      },
      items: {
        include: { ingredient: true },
        orderBy: { createdAt: "asc" },
      },
    } satisfies Prisma.RecipeInclude;
  }
}
