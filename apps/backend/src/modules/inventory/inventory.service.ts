import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { IngredientUnit, Prisma, StockMovementType } from "@prisma/client";
import {
  resolveBranchScope,
  resolveRequiredBranchScope,
} from "../../common/auth/access-scope";
import {
  assertBranchBelongsToActor,
  resolveRestaurantScope,
  resolveRestaurantTenantId,
  resolveSoleActiveTenantId,
} from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import { PrismaService } from "../../prisma/prisma.service";
import type {
  CreateIngredientDto,
  CreateStockMovementDto,
  CreateWarehouseDto,
  InventoryQueryDto,
  UpdateIngredientDto,
  UpdateWarehouseDto,
} from "./dto/inventory.dto";
import { writeAuditLog } from "../audit/audit-write";

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Ombor ro'yxati.
   *
   * Ilgari faqat YARATISH endpoint'i bor edi — shuning uchun admin ekranida
   * foydalanuvchi ombor ID sini qo'lda yozishga majbur edi.
   */
  async listWarehouses(user: AuthenticatedUser, requestedBranchId?: string) {
    const { tenantId, branchId } = await resolveRestaurantScope(
      this.prisma,
      user,
      requestedBranchId,
    );

    return this.prisma.warehouse.findMany({
      where: {
        isActive: true,
        branch: { tenantId },
        ...(branchId ? { branchId } : {}),
      },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        branchId: true,
        branch: { select: { id: true, code: true, name: true } },
      },
    });
  }

  /** Restaurant-owned ingredient catalogue. */
  async listIngredients(user?: AuthenticatedUser) {
    const tenantId = user ? await resolveRestaurantTenantId(this.prisma, user) : await resolveSoleActiveTenantId(this.prisma);
    return this.prisma.ingredient.findMany({
      where: { tenantId, isActive: true },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        unit: true,
        minimumStock: true,
        costPerUnit: true,
      },
    });
  }

  async createIngredient(dto: CreateIngredientDto, user: AuthenticatedUser) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    return this.prisma.$transaction(async (tx) => {
      const ingredient = await tx.ingredient.create({
        data: {
          tenantId,
          name: dto.name,
          unit: dto.unit,
          minimumStock: new Prisma.Decimal(dto.minimumStock),
          costPerUnit: new Prisma.Decimal(dto.costPerUnit),
        },
      });
      await writeAuditLog(tx, {
        tenantId,
        userId: user.id,
        action: "INGREDIENT_CREATED",
        entity: "Ingredient",
        entityId: ingredient.id,
      });
      return ingredient;
    });
  }

  async createWarehouse(dto: CreateWarehouseDto, user: AuthenticatedUser) {
    const branchId = resolveRequiredBranchScope(user, dto.branchId);
    const tenantId = await assertBranchBelongsToActor(
      this.prisma,
      user,
      branchId,
    );

    return this.prisma.$transaction(async (tx) => {
      const warehouse = await tx.warehouse.create({
        data: { branchId, name: dto.name },
      });
      await writeAuditLog(tx, {
        tenantId,
        userId: user.id,
        action: "WAREHOUSE_CREATED",
        entity: "Warehouse",
        entityId: warehouse.id,
        metadata: { branchId },
      });
      return warehouse;
    });
  }

  async updateIngredient(
    id: string,
    dto: UpdateIngredientDto,
    user: AuthenticatedUser,
  ) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const ingredient = await this.prisma.ingredient.findUnique({
      where: { id, tenantId },
    });
    if (!ingredient?.isActive)
      throw new NotFoundException("Active ingredient not found");
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.ingredient.update({
        where: { id, tenantId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.minimumStock !== undefined
            ? { minimumStock: new Prisma.Decimal(dto.minimumStock) }
            : {}),
          ...(dto.costPerUnit !== undefined
            ? { costPerUnit: new Prisma.Decimal(dto.costPerUnit) }
            : {}),
        },
      });
      await writeAuditLog(tx, {
        tenantId,
        userId: user.id,
        action: "INGREDIENT_UPDATED",
        entity: "Ingredient",
        entityId: id,
      });
      return updated;
    });
  }

  async archiveIngredient(id: string, user: AuthenticatedUser) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const ingredient = await this.prisma.ingredient.findUnique({
      where: { id, tenantId },
      include: { _count: { select: { recipeItems: true } } },
    });
    if (!ingredient?.isActive)
      throw new NotFoundException("Active ingredient not found");
    if (ingredient._count.recipeItems > 0) {
      throw new BadRequestException(
        "Ingredient is used by recipes; remove it from recipes first",
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const archived = await tx.ingredient.update({
        where: { id, tenantId },
        data: { isActive: false },
      });
      await writeAuditLog(tx, {
        tenantId,
        userId: user.id,
        action: "INGREDIENT_ARCHIVED",
        entity: "Ingredient",
        entityId: id,
      });
      return archived;
    });
  }

  async permanentlyDeleteIngredients(ids: string[], user: AuthenticatedUser) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const uniqueIds = [...new Set(ids.filter(Boolean))];
    if (!uniqueIds.length)
      throw new BadRequestException("Ingredient IDs are required");
    const rows = await this.prisma.ingredient.findMany({
      where: { id: { in: uniqueIds }, tenantId },
      include: {
        _count: {
          select: { recipeItems: true, stock: true, stockMovements: true },
        },
      },
    });
    if (rows.length !== uniqueIds.length)
      throw new NotFoundException("Ingredient not found");
    const blocked = rows.find(
      (row) =>
        row._count.recipeItems || row._count.stock || row._count.stockMovements,
    );
    if (blocked)
      throw new BadRequestException(
        `Ingredient ${blocked.name} has inventory or recipe history and cannot be deleted`,
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.ingredient.deleteMany({ where: { id: { in: uniqueIds }, tenantId } });
      for (const id of uniqueIds) {
        await writeAuditLog(tx, {
          tenantId,
          userId: user.id,
          action: "INGREDIENT_DELETED",
          entity: "Ingredient",
          entityId: id,
        });
      }
    });
    return { deletedCount: uniqueIds.length };
  }

  async updateWarehouse(
    id: string,
    dto: UpdateWarehouseDto,
    user: AuthenticatedUser,
  ) {
    const warehouse = await this.requireActiveWarehouse(id, user);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.warehouse.update({
        where: { id },
        data: { name: dto.name.trim() },
      });
      await writeAuditLog(tx, {
        tenantId: warehouse.tenantId,
        userId: user.id,
        action: "WAREHOUSE_UPDATED",
        entity: "Warehouse",
        entityId: id,
        metadata: { branchId: warehouse.branchId },
      });
      return updated;
    });
  }

  async archiveWarehouse(id: string, user: AuthenticatedUser) {
    const warehouse = await this.requireActiveWarehouse(id, user);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "branches" WHERE id = ${warehouse.branchId} FOR UPDATE`;

      const currentWarehouse = await tx.warehouse.findFirst({
        where: { id, branchId: warehouse.branchId, isActive: true },
        select: { id: true },
      });
      if (!currentWarehouse) {
        throw new NotFoundException("Active warehouse not found");
      }

      const nonZeroStock = await tx.stock.count({
        where: { warehouseId: id, quantity: { not: 0 } },
      });
      const activeWarehouseCount = await tx.warehouse.count({
        where: { branchId: warehouse.branchId, isActive: true },
      });
      const recipeVariantCount = await tx.recipe.count({
        where: {
          items: { some: {} },
          variant: {
            product: {
              tenantId: warehouse.tenantId,
              OR: [{ branchId: warehouse.branchId }, { branchId: null }],
            },
          },
        },
      });

      if (nonZeroStock > 0) {
        throw new BadRequestException(
          "Warehouse has stock; transfer or zero it before archive",
        );
      }
      if (activeWarehouseCount <= 1 && recipeVariantCount > 0) {
        throw new BadRequestException(
          "Retseptli mahsulotlar uchun kamida bitta faol ombor kerak",
        );
      }

      const archived = await tx.warehouse.update({
        where: { id },
        data: { isActive: false },
      });
      await writeAuditLog(tx, {
        tenantId: warehouse.tenantId,
        userId: user.id,
        action: "WAREHOUSE_ARCHIVED",
        entity: "Warehouse",
        entityId: id,
        metadata: { branchId: warehouse.branchId },
      });
      return archived;
    });
  }

  async permanentlyDeleteWarehouses(ids: string[], user: AuthenticatedUser) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const branchId = resolveBranchScope(user);
    const uniqueIds = [...new Set(ids.filter(Boolean))];
    if (!uniqueIds.length)
      throw new BadRequestException("Warehouse IDs are required");
    const scope = {
      branch: { tenantId, ...(branchId ? { id: branchId } : {}) },
    };
    const rows = await this.prisma.warehouse.findMany({
      where: { id: { in: uniqueIds }, ...scope },
      select: {
        id: true,
        branchId: true,
        name: true,
        stock: { select: { id: true } },
        stockMovements: { select: { id: true } },
      },
    });
    if (rows.length !== uniqueIds.length)
      throw new NotFoundException("Warehouse not found");
    for (const row of rows) resolveBranchScope(user, row.branchId);
    const blocked = rows.find(
      (row) => row.stock.length || row.stockMovements.length,
    );
    if (blocked)
      throw new BadRequestException(
        `Warehouse ${blocked.name} has inventory history and cannot be deleted`,
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.warehouse.deleteMany({
        where: { id: { in: uniqueIds }, ...scope },
      });
      for (const id of uniqueIds) {
        await writeAuditLog(tx, {
          tenantId,
          userId: user.id,
          action: "WAREHOUSE_DELETED",
          entity: "Warehouse",
          entityId: id,
        });
      }
    });
    return { deletedCount: uniqueIds.length };
  }

  async getReadiness(user: AuthenticatedUser, requestedBranchId?: string) {
    const branchId = resolveRequiredBranchScope(user, requestedBranchId);
    const tenantId = await assertBranchBelongsToActor(this.prisma, user, branchId);
    const [activeWarehouses, recipeVariants, inactiveIngredientReferences] =
      await Promise.all([
        this.prisma.warehouse.count({ where: { branchId, isActive: true } }),
        this.prisma.recipe.count({
          where: {
            items: { some: {} },
            variant: { product: { tenantId, OR: [{ branchId }, { branchId: null }] } },
          },
        }),
        this.prisma.recipeItem.count({
          where: {
            ingredient: { tenantId, isActive: false },
            recipe: {
              variant: { product: { tenantId, OR: [{ branchId }, { branchId: null }] } },
            },
          },
        }),
      ]);
    const requiresWarehouse = recipeVariants > 0;
    const issues = [
      ...(requiresWarehouse && activeWarehouses === 0
        ? ["ACTIVE_WAREHOUSE_REQUIRED"]
        : []),
      ...(inactiveIngredientReferences > 0
        ? ["INACTIVE_RECIPE_INGREDIENT"]
        : []),
    ];
    return {
      branchId,
      ready: issues.length === 0,
      activeWarehouses,
      recipeVariants,
      inactiveIngredientReferences,
      issues,
    };
  }

  async createMovement(dto: CreateStockMovementDto, user: AuthenticatedUser) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    return this.prisma.$transaction(async (tx) => {
      const ingredient = await tx.ingredient.findFirst({
        where: { id: dto.ingredientId, tenantId, isActive: true },
      });
      const warehouse = await tx.warehouse.findFirst({
        where: {
          id: dto.warehouseId,
          isActive: true,
          branch: { tenantId },
        },
      });

      if (!ingredient) {
        throw new NotFoundException("Ingredient not found");
      }

      if (!warehouse) {
        throw new NotFoundException("Warehouse not found");
      }

      resolveBranchScope(user, warehouse.branchId);

      return this.applyStockMovement(tx, {
        ingredientId: dto.ingredientId,
        warehouseId: dto.warehouseId,
        type: dto.type,
        quantity: new Prisma.Decimal(dto.quantity),
        reason: dto.reason ?? null,
        createdById: user.id,
      });
    });
  }

  async getStock(query: InventoryQueryDto, user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(
      this.prisma,
      user,
      query.branchId,
    );

    const stockRows = await this.prisma.stock.findMany({
      where: {
        warehouse: {
          branch: { tenantId, ...(branchId ? { id: branchId } : {}) },
        },
        ingredient: { tenantId },
        ...(query.ingredientId ? { ingredientId: query.ingredientId } : {}),
      },
      include: {
        ingredient: true,
        warehouse: { select: { id: true, name: true, branchId: true } },
      },
      orderBy: [
        { ingredient: { name: "asc" } },
        { warehouse: { name: "asc" } },
      ],
    });

    return stockRows.map((row) => ({
      id: row.id,
      warehouse: row.warehouse,
      ingredient: row.ingredient,
      currentQuantity: row.quantity,
      minimumQuantity: row.ingredient.minimumStock,
      status: this.getStockStatus(row.quantity, row.ingredient.minimumStock),
    }));
  }

  async getMovements(query: InventoryQueryDto, user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(
      this.prisma,
      user,
      query.branchId,
    );
    const from = query.from ? new Date(query.from) : undefined;
    const to = query.to ? new Date(query.to) : undefined;

    return this.prisma.stockMovement.findMany({
      where: {
        warehouse: {
          branch: { tenantId, ...(branchId ? { id: branchId } : {}) },
        },
        ingredient: { tenantId },
        ...(query.ingredientId ? { ingredientId: query.ingredientId } : {}),
        ...(query.type ? { type: query.type } : {}),
        ...(from || to
          ? {
              createdAt: {
                ...(from ? { gte: from } : {}),
                ...(to ? { lte: to } : {}),
              },
            }
          : {}),
      },
      include: {
        ingredient: true,
        warehouse: { select: { id: true, name: true, branchId: true } },
        createdBy: {
          select: { id: true, displayName: true, email: true, phone: true },
        },
      },
      orderBy: { createdAt: "desc" },
      take: query.limit,
    });
  }

  async getCost(query: InventoryQueryDto, user: AuthenticatedUser) {
    const { tenantId, branchId } = await resolveRestaurantScope(
      this.prisma,
      user,
      query.branchId,
    );

    const rows = await this.prisma.stock.findMany({
      where: {
        warehouse: {
          branch: { tenantId, ...(branchId ? { id: branchId } : {}) },
        },
        ingredient: { tenantId },
        ...(query.ingredientId ? { ingredientId: query.ingredientId } : {}),
      },
      include: { ingredient: true },
    });

    const ingredients = rows.map((row) => {
      const value = row.quantity.mul(row.ingredient.costPerUnit);

      return {
        ingredientId: row.ingredientId,
        ingredientName: row.ingredient.name,
        quantity: row.quantity,
        costPerUnit: row.ingredient.costPerUnit,
        value,
      };
    });
    const totalInventoryValue = ingredients.reduce(
      (total, ingredient) => total.add(ingredient.value),
      new Prisma.Decimal(0),
    );

    return { totalInventoryValue, ingredients };
  }

  async applyStockMovement(
    tx: Prisma.TransactionClient,
    data: {
      ingredientId: string;
      warehouseId: string;
      type: StockMovementType;
      quantity: Prisma.Decimal;
      reason: string | null;
      createdById?: string | null;
      orderItemId?: string | null;
      sourceType?: string | null;
      sourceId?: string | null;
      sourceItemId?: string | null;
    },
  ) {
    const signedQuantity = this.toSignedQuantity(data.type, data.quantity);
    const existingMovement = await this.findExistingSourceMovement(tx, data);

    if (existingMovement) {
      return existingMovement;
    }

    const movementData = {
      ingredientId: data.ingredientId,
      warehouseId: data.warehouseId,
      type: data.type,
      quantity: signedQuantity,
      reason: data.reason,
      createdById: data.createdById ?? null,
      orderItemId: data.orderItemId ?? null,
      sourceType: data.sourceType ?? null,
      sourceId: data.sourceId ?? null,
      sourceItemId: data.sourceItemId ?? null,
    };
    const movementResult =
      data.sourceType && data.sourceItemId
        ? await this.createOrGetSourceMovement(tx, data, movementData)
        : {
            movement: await tx.stockMovement.create({ data: movementData }),
            created: true,
          };

    if (!movementResult.created) {
      return movementResult.movement;
    }

    const stock = await tx.stock.upsert({
      where: {
        warehouseId_ingredientId: {
          warehouseId: data.warehouseId,
          ingredientId: data.ingredientId,
        },
      },
      create: {
        warehouseId: data.warehouseId,
        ingredientId: data.ingredientId,
        quantity: signedQuantity,
      },
      update: {
        quantity: { increment: signedQuantity },
      },
    });

    if (stock.quantity.lessThan(0)) {
      throw new BadRequestException("Stock cannot go below zero");
    }

    return movementResult.movement;
  }

  convertQuantity(
    quantity: Prisma.Decimal,
    fromUnit: IngredientUnit,
    toUnit: IngredientUnit,
  ): Prisma.Decimal {
    if (fromUnit === toUnit) {
      return quantity;
    }

    if (fromUnit === IngredientUnit.KG && toUnit === IngredientUnit.GRAM) {
      return quantity.mul(1000);
    }

    if (fromUnit === IngredientUnit.GRAM && toUnit === IngredientUnit.KG) {
      return quantity.div(1000);
    }

    throw new BadRequestException(
      `Recipe unit ${fromUnit} is incompatible with ingredient stock unit ${toUnit}`,
    );
  }

  private toSignedQuantity(
    type: StockMovementType,
    quantity: Prisma.Decimal,
  ): Prisma.Decimal {
    if (type === StockMovementType.OUT || type === StockMovementType.WASTE) {
      return quantity.negated();
    }

    return quantity;
  }

  private getStockStatus(
    quantity: Prisma.Decimal,
    minimumStock: Prisma.Decimal,
  ) {
    if (quantity.lessThanOrEqualTo(0)) {
      return "OUT_OF_STOCK";
    }

    if (quantity.lessThanOrEqualTo(minimumStock)) {
      return "LOW_STOCK";
    }

    return "NORMAL";
  }

  private async findExistingSourceMovement(
    tx: Prisma.TransactionClient,
    data: {
      ingredientId: string;
      warehouseId: string;
      sourceType?: string | null;
      sourceItemId?: string | null;
    },
  ) {
    if (!data.sourceType || !data.sourceItemId) {
      return null;
    }

    return tx.stockMovement.findFirst({
      where: {
        sourceType: data.sourceType,
        sourceItemId: data.sourceItemId,
        ingredientId: data.ingredientId,
        warehouseId: data.warehouseId,
      },
    });
  }

  private async createOrGetSourceMovement(
    tx: Prisma.TransactionClient,
    data: {
      ingredientId: string;
      warehouseId: string;
      sourceType?: string | null;
      sourceItemId?: string | null;
    },
    movementData: Prisma.StockMovementCreateManyInput,
  ): Promise<{
    movement: Prisma.StockMovementGetPayload<Record<string, never>>;
    created: boolean;
  }> {
    // PostgreSQL aborts the transaction after a unique violation; skip duplicates at insert time.
    const result = await tx.stockMovement.createMany({
      data: movementData,
      skipDuplicates: true,
    });
    const movement = await this.findExistingSourceMovement(tx, data);
    if (!movement) {
      throw new Error("Stock movement insert was not visible after creation");
    }
    return { movement, created: result.count > 0 };
  }

  private async requireActiveWarehouse(id: string, user: AuthenticatedUser) {
    const tenantId = await resolveRestaurantTenantId(this.prisma, user);
    const warehouse = await this.prisma.warehouse.findFirst({
      where: { id, isActive: true, branch: { tenantId } },
      select: { id: true, branchId: true },
    });
    if (!warehouse) throw new NotFoundException("Active warehouse not found");
    resolveBranchScope(user, warehouse.branchId);
    return { ...warehouse, tenantId };
  }
}
