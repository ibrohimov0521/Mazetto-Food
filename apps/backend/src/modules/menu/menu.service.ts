import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { resolveSoleActiveTenantId } from "../../common/auth/tenant-scope";
import type { AuthenticatedUser } from "../../common/types/authenticated-user";
import {
  customerVisibleProductCodeSet,
  isCustomerVisibleProductCode,
  legacyProductCodeSet,
} from "../customers/customer-catalog-visibility";
import type { ListMenuDto } from "./dto/list-menu.dto";
import type {
  CreateCategoryDto,
  CreateModifierDto,
  CreateProductDto,
  MiniCategoryDto,
  UpdateCategoryDto,
  UpdateModifierDto,
  UpdateProductDto,
  QuickEditProductDto,
} from "./dto/menu-management.dto";
import { validateProductBundleItems } from "./product-bundle-items";
import { writeAuditLog } from "../audit/audit-write";

/*
 * Mahsulot-modifikator bog'lamining guruh sozlamalari.
 *
 * So'rovda maydon KO'RSATILMAGAN bo'lsa, eski qiymat qaytariladi.
 * Bu `deleteMany` + `createMany` naqshi uchun zarur: aks holda har
 * saqlash sozlamalarni standart qiymatga qaytarardi.
 *
 * Eski yozuv ham bo'lmasa (yangi bog'lam) — sxemadagi standart
 * qiymatlar: majburiy emas, kamida 0 ta tanlov.
 *
 * `maxSelect` sxemada `Int?` va `null` "yuqori chegara YO'Q" degani,
 * shuning uchun u ataylab `null` bilan saqlanadi: uni 1 ga aylantirish
 * cheksiz tanlovli guruhni jimgina bitta tanlovga qisib qo'yardi.
 */
export function productModifierSettings(
  modifier: {
    isRequired?: boolean;
    minSelect?: number;
    maxSelect?: number;
  },
  previous?: {
    isRequired: boolean;
    minSelect: number;
    maxSelect: number | null;
  },
) {
  const isRequired = modifier.isRequired ?? previous?.isRequired ?? false;
  const settings = {
    isRequired,
    minSelect:
      modifier.minSelect ?? previous?.minSelect ?? (isRequired ? 1 : 0),
    maxSelect: modifier.maxSelect ?? previous?.maxSelect ?? null,
  };

  if (settings.isRequired && settings.minSelect < 1) {
    throw new BadRequestException(
      "Majburiy qo'shimcha uchun eng kam tanlov kamida 1",
    );
  }
  if (settings.maxSelect !== null && settings.minSelect > settings.maxSelect) {
    throw new BadRequestException(
      "Eng ko'p tanlov eng kam tanlovdan kichik bo'la olmaydi",
    );
  }

  return settings;
}

export function assertUniqueProductModifiers(
  modifiers: Array<{ modifierId: string }> | undefined,
): void {
  if (!modifiers) return;
  const ids = new Set<string>();

  for (const modifier of modifiers) {
    if (ids.has(modifier.modifierId)) {
      throw new BadRequestException(
        "Bir qo'shimchani mahsulotga ikki marta biriktirib bo'lmaydi",
      );
    }
    ids.add(modifier.modifierId);
  }
}

@Injectable()
export class MenuService {
  constructor(private readonly prisma: PrismaService) {}

  async listCategories(query: ListMenuDto) {
    const tenantId = await this.assertSingleTenantCatalog();
    return this.prisma.category.findMany({
      where: {
        tenantId,
        ...(query.includeInactive === "true" ? {} : { isActive: true }),
        ...(query.branchId
          ? { OR: [{ branchId: query.branchId }, { branchId: null }] }
          : {}),
      },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        branchId: true,
        parentId: true,
        code: true,
        name: true,
        description: true,
        imageUrl: true,
        isActive: true,
        sortOrder: true,
        miniCategories: {
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
          select: {
            id: true,
            icon: true,
            name: true,
            sortOrder: true,
            _count: { select: { products: true } },
          },
        },
        _count: {
          select: {
            products: true,
            children: true,
          },
        },
      },
    });
  }

  async listProducts(query: ListMenuDto) {
    const tenantId = await this.assertSingleTenantCatalog();
    const products = await this.prisma.product.findMany({
      where: {
        tenantId,
        ...(query.includeInactive === "true" ? {} : { isAvailable: true }),
        ...(query.branchId
          ? { OR: [{ branchId: query.branchId }, { branchId: null }] }
          : {}),
        ...this.unavailableProductWhere(query.branchId),
        ...(query.categoryId ? { categoryId: query.categoryId } : {}),
        ...(query.recommended === "true" ? { isRecommended: true } : {}),
      },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        updatedAt: true,
        branchId: true,
        categoryId: true,
        miniCategoryId: true,
        code: true,
        name: true,
        description: true,
        imageUrl: true,
        preparationTime: true,
        sellingPrice: true,
        isAvailable: true,
        isRecommended: true,
        isCombo: true,
        sortOrder: true,
        printerRouting: true,
        category: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        variants: {
          where: query.includeInactive === "true" ? {} : { isAvailable: true },
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
          select: {
            id: true,
            code: true,
            name: true,
            sellingPrice: true,
            costPrice: true,
            isDefault: true,
            isAvailable: true,
            sortOrder: true,
          },
        },
        bundleItems: {
          orderBy: { sortOrder: "asc" },
          select: {
            id: true,
            componentCode: true,
            componentName: true,
            componentVariantId: true,
            quantity: true,
            unitLabel: true,
            sortOrder: true,
            componentProduct: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
          },
        },
        modifiers: {
          orderBy: { sortOrder: "asc" },
          select: {
            isRequired: true,
            minSelect: true,
            maxSelect: true,
            sortOrder: true,
            modifier: {
              select: {
                id: true,
                code: true,
                name: true,
                description: true,
                imageUrl: true,
                price: true,
                sortOrder: true,
              },
            },
          },
          where: {
            modifier: { isActive: true },
          },
        },
      },
    });

    return products.map((product) => ({
      ...product,
      catalogVisibility: this.getCatalogVisibility(product.code),
    }));
  }

  async getProduct(id: string) {
    const tenantId = await this.assertSingleTenantCatalog();
    const product = await this.prisma.product.findUnique({
      where: { id, tenantId },
      select: {
        id: true,
        updatedAt: true,
        branchId: true,
        categoryId: true,
        miniCategoryId: true,
        code: true,
        name: true,
        description: true,
        imageUrl: true,
        preparationTime: true,
        sellingPrice: true,
        costPrice: true,
        isAvailable: true,
        isRecommended: true,
        isCombo: true,
        sortOrder: true,
        printerRouting: true,
        category: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        variants: {
          where: { isAvailable: true },
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
          select: {
            id: true,
            code: true,
            name: true,
            sellingPrice: true,
            costPrice: true,
            isDefault: true,
            isAvailable: true,
            sortOrder: true,
          },
        },
        modifiers: {
          orderBy: { sortOrder: "asc" },
          select: {
            isRequired: true,
            minSelect: true,
            maxSelect: true,
            sortOrder: true,
            modifier: {
              select: {
                id: true,
                code: true,
                name: true,
                description: true,
                imageUrl: true,
                price: true,
                isActive: true,
                sortOrder: true,
              },
            },
          },
        },
        bundleItems: {
          orderBy: { sortOrder: "asc" },
          select: {
            id: true,
            componentCode: true,
            componentName: true,
            componentVariantId: true,
            quantity: true,
            unitLabel: true,
            sortOrder: true,
            componentProduct: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
          },
        },
        /*
         * Filial bo'yicha mavjudlik — admin mahsulot tahrirlash ekranida
         * qaysi filialda mahsulot yopilganini ko'rsatish uchun.
         * O'zgartirish `PATCH /branches/:id/product-availability` orqali.
         */
        branchAvailabilities: {
          select: {
            id: true,
            branchId: true,
            status: true,
            reason: true,
            updatedAt: true,
            branch: { select: { id: true, code: true, name: true } },
          },
        },
      },
    });

    if (!product) {
      throw new NotFoundException("Product not found");
    }

    return {
      ...product,
      catalogVisibility: this.getCatalogVisibility(product.code),
    };
  }

  private getCatalogVisibility(
    code: string,
  ): "CANONICAL" | "LEGACY" | "CUSTOM" | "INTERNAL" {
    if (customerVisibleProductCodeSet.has(code)) {
      return "CANONICAL";
    }

    if (legacyProductCodeSet.has(code)) {
      return "LEGACY";
    }

    return isCustomerVisibleProductCode(code) ? "CUSTOM" : "INTERNAL";
  }

  async createCategory(dto: CreateCategoryDto) {
    const tenantId = await this.assertSingleTenantCatalog();
    await this.assertValidCategoryParent(
      null,
      dto.parentId ?? null,
      dto.branchId ?? null,
      tenantId,
    );

    return this.prisma.category.create({
      data: {
        tenantId,
        branchId: dto.branchId ?? null,
        code: this.createCode(dto.name),
        name: dto.name,
        description: dto.description ?? null,
        imageUrl: dto.image ?? null,
        parentId: dto.parentId ?? null,
        sortOrder: dto.sortOrder,
      },
    });
  }

  async updateCategory(id: string, dto: UpdateCategoryDto) {
    const tenantId = await this.assertSingleTenantCatalog();
    const category = await this.prisma.category.findUnique({
      where: { id, tenantId },
      select: { id: true, branchId: true },
    });

    if (!category) {
      throw new NotFoundException("Category not found");
    }
    if (dto.parentId !== undefined) {
      await this.assertValidCategoryParent(id, dto.parentId, category.branchId, tenantId);
    }

    return this.prisma.category.update({
      where: { id, tenantId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description }
          : {}),
        ...(dto.image !== undefined ? { imageUrl: dto.image } : {}),
        ...(dto.parentId !== undefined ? { parentId: dto.parentId } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
  }

  async deleteCategory(id: string) {
    const tenantId = await this.assertSingleTenantCatalog();
    await this.assertCategory(id, tenantId);
    const dependencies = await this.prisma.category.findUnique({
      where: { id, tenantId },
      select: {
        _count: {
          select: {
            children: { where: { isActive: true } },
            products: { where: { isAvailable: true } },
          },
        },
      },
    });

    if (dependencies?._count.children) {
      throw new BadRequestException(
        "Avval quyi kategoriyalarni ko'chiring yoki arxivlang",
      );
    }
    if (dependencies?._count.products) {
      throw new BadRequestException(
        "Avval kategoriya mahsulotlarini ko'chiring yoki menyudan oling",
      );
    }

    return this.prisma.category.update({
      where: { id, tenantId },
      data: { isActive: false },
    });
  }

  async permanentlyDeleteCategories(ids: string[], user: AuthenticatedUser) {
    const tenantId = await this.assertSingleTenantCatalog();
    const uniqueIds = [
      ...new Set(
        (ids ?? []).filter((id) => typeof id === "string" && id.trim()),
      ),
    ];
    if (!uniqueIds.length) {
      throw new BadRequestException("Kamida bitta kategoriya tanlanishi kerak");
    }

    const categories = await this.prisma.category.findMany({
      where: { id: { in: uniqueIds }, tenantId },
      select: {
        id: true,
        name: true,
        _count: {
          select: { products: true, children: true, promotions: true },
        },
      },
    });
    if (categories.length !== uniqueIds.length) {
      throw new NotFoundException("Tanlangan kategoriyalarning biri topilmadi");
    }

    const blocked = categories.find(
      (category) =>
        category._count.products ||
        category._count.children ||
        category._count.promotions,
    );
    if (blocked) {
      throw new BadRequestException(
        "“" +
          blocked.name +
          "” kategoriyasida mahsulot, quyi kategoriya yoki aksiya bor. Avval bog'lanmalarni xavfsiz ko'chiring.",
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.category.deleteMany({ where: { id: { in: uniqueIds }, tenantId } });
      for (const category of categories) {
        await writeAuditLog(tx, {
          tenantId,
          userId: user.id,
          action: "MENU_CATEGORY_DELETED",
          entity: "Category",
          entityId: category.id,
          metadata: { name: category.name },
        });
      }
    });
    return { deleted: true, count: uniqueIds.length, ids: uniqueIds };
  }

  async createMiniCategory(categoryId: string, dto: MiniCategoryDto) {
    const tenantId = await this.assertSingleTenantCatalog();
    await this.assertDrinkCategory(categoryId, tenantId);
    return this.prisma.miniCategory.create({
      data: { categoryId, name: this.miniCategoryName(dto.name), sortOrder: dto.sortOrder },
    });
  }

  async updateMiniCategory(categoryId: string, id: string, dto: MiniCategoryDto) {
    const tenantId = await this.assertSingleTenantCatalog();
    await this.assertDrinkCategory(categoryId, tenantId);
    const result = await this.prisma.miniCategory.updateMany({
      where: { id, categoryId },
      data: { name: this.miniCategoryName(dto.name), sortOrder: dto.sortOrder },
    });
    if (!result.count) throw new NotFoundException("Mini kategoriya topilmadi");
    return { updated: true };
  }

  async deleteMiniCategory(categoryId: string, id: string, user: AuthenticatedUser) {
    const tenantId = await this.assertSingleTenantCatalog();
    await this.assertDrinkCategory(categoryId, tenantId);
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.miniCategory.deleteMany({ where: { id, categoryId } });
      if (!result.count) throw new NotFoundException("Mini kategoriya topilmadi");
      await writeAuditLog(tx, {
        tenantId,
        userId: user.id,
        action: "MENU_MINI_CATEGORY_DELETED",
        entity: "MiniCategory",
        entityId: id,
        metadata: { categoryId },
      });
      return { deleted: true };
    });
  }

  private async assertDrinkCategory(categoryId: string, tenantId: string) {
    const category = await this.prisma.category.findFirst({
      where: {
        id: categoryId,
        tenantId,
        code: "DRINKS",
        OR: [{ branchId: null }, { branch: { tenantId } }],
      },
      select: { id: true },
    });
    if (!category) {
      throw new BadRequestException("Mini kategoriyalar ichimliklar bo'limiga qo'shiladi");
    }
  }

  private miniCategoryName(value: string) {
    const name = value.trim();
    if (!name || /^(barchasi|все)$/iu.test(name)) {
      throw new BadRequestException("Mini kategoriya uchun boshqa nom kiriting");
    }
    return name;
  }

  private async assertMiniCategory(
    tx: Prisma.TransactionClient,
    categoryId: string,
    miniCategoryId: string,
  ) {
    const miniCategory = await tx.miniCategory.findFirst({
      where: { id: miniCategoryId, categoryId },
      select: { id: true },
    });
    if (!miniCategory) {
      throw new BadRequestException("Mini kategoriya tanlangan kategoriyaga tegishli emas");
    }
  }

  async createProduct(dto: CreateProductDto) {
    if (!dto.variants?.length || dto.variants.some(({ price }) => !Number.isFinite(price) || price < 0)) {
      throw new BadRequestException("Mahsulot narxi kiritilishi shart");
    }
    if (dto.confirmFreePrice !== true && dto.variants.some(({ price }) => price === 0)) {
      throw new BadRequestException("0 so‘m narxli variantlar bepul berilishini tasdiqlang");
    }
    const tenantId = await this.assertSingleTenantCatalog();
    assertUniqueProductModifiers(dto.modifiers);
    validateProductBundleItems(dto.bundleItems ?? [], dto.isCombo ?? false);
    const defaultVariant =
      dto.variants.find((variant) => variant.isDefault) ?? dto.variants[0]!;
    const defaultVariantIndex = Math.max(
      dto.variants?.findIndex((variant) => variant === defaultVariant) ?? -1,
      0,
    );
    const sellingPrice = new Prisma.Decimal(defaultVariant.price);

    const product = await this.prisma.$transaction(async (tx) => {
      if (dto.miniCategoryId) {
        await this.assertMiniCategory(tx, dto.categoryId, dto.miniCategoryId);
      }
      const product = await tx.product.create({
        data: {
          tenantId,
          branchId: dto.branchId ?? null,
          categoryId: dto.categoryId,
          miniCategoryId: dto.miniCategoryId || null,
          code: this.createCode(dto.name),
          name: dto.name,
          description: dto.description ?? null,
          imageUrl: dto.image ?? null,
          preparationTime: dto.preparationTime ?? null,
          sellingPrice,
          costPrice: defaultVariant?.costPrice
            ? new Prisma.Decimal(defaultVariant.costPrice)
            : null,
          isAvailable: true,
          isCombo: dto.isCombo ?? false,
          isRecommended: dto.isRecommended ?? false,
          sortOrder: dto.sortOrder ?? 0,
          printerRouting: dto.printerRouting ?? "KITCHEN",
        },
      });

      if (dto.variants?.length) {
        await tx.productVariant.createMany({
          data: dto.variants.map((variant, index) => ({
            productId: product.id,
            code: this.createCode(variant.name),
            name: variant.name,
            sellingPrice: new Prisma.Decimal(variant.price),
            costPrice:
              variant.costPrice !== undefined
                ? new Prisma.Decimal(variant.costPrice)
                : null,
            isDefault: index === defaultVariantIndex,
            isAvailable: true,
            sortOrder: index,
          })),
        });
      }

      if (dto.modifiers?.length) {
        await tx.productModifier.createMany({
          data: dto.modifiers.map((modifier, index) => ({
            productId: product.id,
            modifierId: modifier.modifierId,
            ...productModifierSettings(modifier),
            sortOrder: modifier.sortOrder ?? index,
          })),
          skipDuplicates: true,
        });
      }

      if (dto.bundleItems?.length) {
        await this.syncProductBundleItems(tx, product.id, dto.bundleItems);
      }

      return product;
    });

    return this.getProduct(product.id);
  }

  private checkedProductRevision(value: string): Date {
    const date = new Date(value);
    if (typeof value !== "string" || !Number.isFinite(date.getTime()) || date.toISOString() !== value) {
      throw new BadRequestException("Mahsulot versiyasi noto‘g‘ri");
    }
    return date;
  }

  private changedProductRevision(previous: Date): Date {
    return new Date(Math.max(Date.now(), previous.getTime() + 1));
  }

  async quickEditProduct(id: string, dto: QuickEditProductDto, user: AuthenticatedUser) {
    const tenantId = await this.assertSingleTenantCatalog();
    if (user.tenantId && user.tenantId !== tenantId) throw new ForbiddenException("Tenant scope mismatch");
    const expected = this.checkedProductRevision(dto.expectedUpdatedAt);
    const changes = {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.isRecommended !== undefined ? { isRecommended: dto.isRecommended } : {}),
      ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
    };
    if (!Object.keys(changes).length || changes.name === "") {
      throw new BadRequestException("Kamida bitta to‘g‘ri o‘zgarish kerak");
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.product.findUnique({ where: { id, tenantId }, select: { id: true, name: true, sortOrder: true, isRecommended: true, updatedAt: true } });
      if (!row) throw new NotFoundException("Product not found");
      if (row.updatedAt.getTime() !== expected.getTime()) throw new ConflictException("Mahsulot boshqa joyda o‘zgargan. Ro‘yxatni yangilang.");
      const changed = await tx.product.updateMany({
        where: { id, tenantId, updatedAt: expected },
        data: { ...changes, updatedAt: this.changedProductRevision(expected) },
      });
      if (changed.count !== 1) throw new ConflictException("Mahsulot boshqa joyda o‘zgargan. Ro‘yxatni yangilang.");
      await writeAuditLog(tx, {
        tenantId, userId: user.id, action: "PRODUCT_UPDATED", entity: "Product", entityId: id,
        metadata: { fields: Object.keys(changes), before: { name: row.name, sortOrder: row.sortOrder, isRecommended: row.isRecommended }, changes, source: "quick-edit" },
      });
      return tx.product.findUniqueOrThrow({ where: { id, tenantId }, select: { id: true, name: true, sortOrder: true, isRecommended: true, updatedAt: true } });
    });
  }

  async updateProduct(
    id: string,
    dto: UpdateProductDto,
    user?: AuthenticatedUser,
  ) {
    const tenantId = await this.assertSingleTenantCatalog();
    const existingProduct = await this.prisma.product.findUnique({
      where: { id, tenantId },
      select: {
        id: true,
        isCombo: true,
        categoryId: true,
        _count: { select: { bundleItems: true } },
      },
    });
    if (!existingProduct) throw new NotFoundException("Product not found");
    assertUniqueProductModifiers(dto.modifiers);
    const nextIsCombo = dto.isCombo ?? existingProduct.isCombo;
    if (dto.bundleItems !== undefined) {
      validateProductBundleItems(dto.bundleItems, nextIsCombo);
    } else if (
      dto.isCombo === true &&
      existingProduct._count.bundleItems === 0
    ) {
      validateProductBundleItems([], true);
    }

    await this.prisma.$transaction(async (tx) => {
      if (dto.expectedUpdatedAt !== undefined) {
        const expected = this.checkedProductRevision(dto.expectedUpdatedAt);
        const locked = await tx.product.updateMany({ where: { id, tenantId, updatedAt: expected }, data: { updatedAt: this.changedProductRevision(expected) } });
        if (locked.count !== 1) throw new ConflictException("Mahsulot boshqa joyda o‘zgargan. Ro‘yxatni yangilang.");
      }
      if (dto.miniCategoryId) {
        await this.assertMiniCategory(
          tx,
          dto.categoryId ?? existingProduct.categoryId,
          dto.miniCategoryId,
        );
      }
      const categoryChanged =
        dto.categoryId !== undefined && dto.categoryId !== existingProduct.categoryId;
      await tx.product.update({
        where: dto.categoryId !== undefined || dto.miniCategoryId !== undefined
          ? { id, tenantId, categoryId: existingProduct.categoryId }
          : { id, tenantId },
        data: {
          ...(dto.miniCategoryId !== undefined || categoryChanged
            ? { miniCategoryId: dto.miniCategoryId || null }
            : {}),
          ...(dto.categoryId !== undefined
            ? { categoryId: dto.categoryId }
            : {}),
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description }
            : {}),
          ...(dto.image !== undefined ? { imageUrl: dto.image } : {}),
          ...(dto.isActive !== undefined ? { isAvailable: dto.isActive } : {}),
          ...(dto.isCombo !== undefined ? { isCombo: dto.isCombo } : {}),
          ...(dto.isRecommended !== undefined
            ? { isRecommended: dto.isRecommended }
            : {}),
          ...(dto.preparationTime !== undefined
            ? { preparationTime: dto.preparationTime }
            : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.printerRouting !== undefined
            ? { printerRouting: dto.printerRouting }
            : {}),
        },
      });

      if (dto.variants) {
        const defaultVariant =
          dto.variants.find((variant) => variant.isDefault) ?? dto.variants[0];
        const defaultVariantIndex = Math.max(
          dto.variants.findIndex((variant) => variant === defaultVariant),
          0,
        );

        await tx.productVariant.updateMany({
          where: { productId: id },
          data: { isAvailable: false },
        });

        for (const [index, variant] of dto.variants.entries()) {
          if (variant.id) {
            const ownedVariant = await tx.productVariant.findFirst({
              where: { id: variant.id, productId: id },
              select: { id: true },
            });
            if (!ownedVariant) {
              throw new BadRequestException(
                "Variant bu mahsulotga tegishli emas",
              );
            }
            await tx.productVariant.update({
              where: { id: variant.id },
              data: {
                name: variant.name,
                sellingPrice: new Prisma.Decimal(variant.price),
                costPrice:
                  variant.costPrice !== undefined
                    ? new Prisma.Decimal(variant.costPrice)
                    : null,
                isDefault: index === defaultVariantIndex,
                isAvailable: true,
                sortOrder: index,
              },
            });
          } else {
            await tx.productVariant.create({
              data: {
                productId: id,
                code: this.createCode(variant.name),
                name: variant.name,
                sellingPrice: new Prisma.Decimal(variant.price),
                costPrice:
                  variant.costPrice !== undefined
                    ? new Prisma.Decimal(variant.costPrice)
                    : null,
                isDefault: index === defaultVariantIndex,
                sortOrder: index,
              },
            });
          }
        }

        if (defaultVariant) {
          await tx.product.update({
            where: { id, tenantId },
            data: {
              sellingPrice: new Prisma.Decimal(defaultVariant.price),
              costPrice:
                defaultVariant.costPrice !== undefined
                  ? new Prisma.Decimal(defaultVariant.costPrice)
                  : null,
            },
          });
        }
      }

      if (dto.modifiers) {
        /*
         * MAVJUD SOZLAMALAR SAQLANADI.
         *
         * Bu blok `deleteMany` + `createMany` qiladi, ya'ni har saqlashda
         * bog'lamlar qaytadan yaratiladi. Ilgari faqat `modifierId` va
         * indeks yozilardi — natijada mahsulot har saqlanganda
         * `isRequired`, `minSelect`, `maxSelect` standart qiymatga
         * tushib ketardi va admin buni sezmasdi ham.
         *
         * Endi eski qiymatlar OLDIN o'qiladi va so'rovda aniq
         * ko'rsatilmagan maydonlar o'sha joyidan tiklanadi.
         */
        const previous = await tx.productModifier.findMany({
          where: { productId: id },
          select: {
            modifierId: true,
            isRequired: true,
            minSelect: true,
            maxSelect: true,
            sortOrder: true,
          },
        });
        const previousByModifier = new Map(
          previous.map((link) => [link.modifierId, link]),
        );

        await tx.productModifier.deleteMany({ where: { productId: id } });
        await tx.productModifier.createMany({
          data: dto.modifiers.map((modifier, index) => {
            const before = previousByModifier.get(modifier.modifierId);

            return {
              productId: id,
              modifierId: modifier.modifierId,
              ...productModifierSettings(modifier, before),
              sortOrder: modifier.sortOrder ?? before?.sortOrder ?? index,
            };
          }),
          skipDuplicates: true,
        });
      }

      if (dto.bundleItems !== undefined) {
        await this.syncProductBundleItems(tx, id, dto.bundleItems);
      } else if (dto.isCombo === false) {
        await tx.productBundleItem.deleteMany({
          where: { bundleProductId: id },
        });
      }

      await writeAuditLog(tx, {
        tenantId,
        userId: user?.id ?? null,
        action: "PRODUCT_UPDATED",
        entity: "Product",
        entityId: id,
        metadata: {
          fields: Object.keys(dto).filter(key => key !== "expectedUpdatedAt"),
          variantCount: dto.variants?.length,
          modifierCount: dto.modifiers?.length,
          bundleItemCount: dto.bundleItems?.length,
        },
      });
    });

    return this.getProduct(id);
  }

  private async transitionProductVersion(tx: Prisma.TransactionClient, id: string, tenantId: string, available: boolean, revision?: string) {
    if (revision === undefined) return tx.product.update({ where: { id, tenantId }, data: { isAvailable: available } });
    const expected = this.checkedProductRevision(revision);
    const result = await tx.product.updateMany({ where: { id, tenantId, updatedAt: expected }, data: { isAvailable: available, updatedAt: this.changedProductRevision(expected) } });
    if (result.count !== 1) throw new ConflictException("Mahsulot boshqa joyda o‘zgargan. Ro‘yxatni yangilang.");
    return tx.product.findUniqueOrThrow({ where: { id, tenantId } });
  }

  async deleteProduct(id: string, user: AuthenticatedUser, revision?: string) {
    const tenantId = await this.assertSingleTenantCatalog();
    const product = await this.prisma.product.findUnique({
      where: { id, tenantId },
      select: { id: true, name: true },
    });
    if (!product) throw new NotFoundException("Product not found");

    return this.prisma.$transaction(async (tx) => {
      const archived = await this.transitionProductVersion(tx, id, tenantId, false, revision);
      await writeAuditLog(tx, {
        tenantId,
        userId: user.id,
        action: "PRODUCT_ARCHIVED",
        entity: "Product",
        entityId: id,
        metadata: { name: product.name },
      });
      return archived;
    });
  }

  async restoreProduct(id: string, user: AuthenticatedUser, revision?: string) {
    const tenantId = await this.assertSingleTenantCatalog();
    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findUnique({
        where: { id, tenantId },
        select: { id: true, name: true },
      });
      if (!product) throw new NotFoundException("Product not found");

      const restored = await this.transitionProductVersion(tx, id, tenantId, true, revision);
      await writeAuditLog(tx, {
        tenantId,
        userId: user.id,
        action: "PRODUCT_RESTORED",
        entity: "Product",
        entityId: id,
        metadata: { name: product.name },
      });
      return restored;
    });
  }

  async permanentlyDeleteProduct(id: string, user: AuthenticatedUser) {
    await this.permanentlyDeleteProducts([id], user);
    return { deleted: true, id };
  }

  async permanentlyDeleteProducts(ids: string[], user: AuthenticatedUser, expectedVersions?: Record<string, string>) {
    const tenantId = await this.assertSingleTenantCatalog();
    const uniqueIds = [
      ...new Set(
        (ids ?? []).filter((id) => typeof id === "string" && id.trim()),
      ),
    ];
    if (!uniqueIds.length) {
      throw new BadRequestException("Kamida bitta mahsulot tanlanishi kerak");
    }

    return this.prisma.$transaction(async (tx) => {
      // Lock products and variants so concurrent cart or order writes cannot
      // race the permanent deletion.
      await tx.$queryRawUnsafe(
        'SELECT id FROM products WHERE id = ANY($1::text[]) AND "tenantId" = $2 FOR UPDATE',
        uniqueIds, tenantId,
      );
      await tx.$queryRawUnsafe(
        'SELECT v.id FROM product_variants v JOIN products p ON p.id = v."productId" WHERE p.id = ANY($1::text[]) AND p."tenantId" = $2 FOR UPDATE OF v',
        uniqueIds, tenantId,
      );

      const products = await tx.product.findMany({
        where: { id: { in: uniqueIds }, tenantId },
        select: { id: true, code: true, name: true, updatedAt: true },
      });
      if (products.length !== uniqueIds.length) {
        throw new NotFoundException("Tanlangan mahsulotlarning biri topilmadi");
      }

      if (expectedVersions !== undefined) {
        if (!expectedVersions || typeof expectedVersions !== "object" ||
            products.some(product => !Object.hasOwn(expectedVersions, product.id) || this.checkedProductRevision(expectedVersions[product.id]!).getTime() !== product.updatedAt.getTime())) {
          throw new ConflictException("Tanlangan mahsulot o‘zgargan. Ro‘yxatni yangilang.");
        }
      }

      // Database relations remove product-owned configuration and detach
      // optional catalog links. Historical order-item snapshots stay intact.
      const deletedIds: string[] = [];
      for (const product of products) {
        const removedCartItems = await tx.cartItem.deleteMany({
          where: { productId: product.id },
        });
        await tx.product.delete({ where: { id: product.id, tenantId } });
        await writeAuditLog(tx, {
          tenantId,
          userId: user.id,
          action: "PRODUCT_PERMANENTLY_DELETED",
          entity: "Product",
          entityId: product.id,
          metadata: {
            name: product.name,
            code: product.code,
            removedCartItems: removedCartItems.count,
          },
        });
        deletedIds.push(product.id);
      }

      return { deleted: true, count: deletedIds.length, ids: deletedIds };
    });
  }

  /**
   * Modifier katalogi.
   *
   * Ilgari faqat YARATISH endpoint'i bor edi, ro'yxat yo'q edi — shuning uchun
   * mahsulot tahrirlashda modifier tanlash imkoniyati qurib bo'lmasdi.
   */
  async listModifiers(includeInactive = false) {
    const tenantId = await this.assertSingleTenantCatalog();
    return this.prisma.modifier.findMany({
      where: { tenantId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: {
        _count: { select: { products: true } },
      },
    });
  }

  async updateModifier(id: string, dto: UpdateModifierDto) {
    const tenantId = await this.assertSingleTenantCatalog();
    await this.assertModifier(id, tenantId);

    return this.prisma.modifier.update({
      where: { id, tenantId },
      data: {
        ...(dto.name === undefined ? {} : { name: dto.name }),
        ...(dto.price === undefined
          ? {}
          : { price: new Prisma.Decimal(dto.price) }),
        ...(dto.description === undefined
          ? {}
          : { description: dto.description }),
        ...(dto.isActive === undefined ? {} : { isActive: dto.isActive }),
        ...(dto.sortOrder === undefined ? {} : { sortOrder: dto.sortOrder }),
      },
    });
  }

  private assertSingleTenantCatalog() {
    return resolveSoleActiveTenantId(this.prisma);
  }

  private async assertModifier(id: string, tenantId: string): Promise<void> {
    const modifier = await this.prisma.modifier.findUnique({
      where: { id, tenantId },
      select: { id: true },
    });

    if (!modifier) {
      throw new NotFoundException("Modifier not found");
    }
  }

  async createModifier(dto: CreateModifierDto) {
    const tenantId = await this.assertSingleTenantCatalog();
    return this.prisma.modifier.create({
      data: {
        tenantId,
        code: this.createCode(dto.name),
        name: dto.name,
        price: new Prisma.Decimal(dto.price),
        /*
         * Ilgari faqat nom va narx yozilardi, ya'ni admin panel har
         * yangi modifikatordan keyin ikkinchi PATCH yuborishga majbur
         * bo'lardi va shu ikki so'rov orasida modifikator noto'g'ri
         * tartibda ko'rinardi.
         */
        ...(dto.description === undefined
          ? {}
          : { description: dto.description }),
        ...(dto.sortOrder === undefined ? {} : { sortOrder: dto.sortOrder }),
        ...(dto.isActive === undefined ? {} : { isActive: dto.isActive }),
      },
    });
  }

  async permanentlyDeleteModifiers(ids: string[]) {
    const tenantId = await this.assertSingleTenantCatalog();
    const uniqueIds = [
      ...new Set(
        (ids ?? []).filter((id) => typeof id === "string" && id.trim()),
      ),
    ];
    if (!uniqueIds.length)
      throw new BadRequestException("Kamida bitta qo'shimcha tanlanishi kerak");
    const rows = await this.prisma.modifier.findMany({
      where: { id: { in: uniqueIds }, tenantId },
      select: {
        id: true,
        name: true,
        products: { select: { productId: true } },
      },
    });
    if (rows.length !== uniqueIds.length)
      throw new NotFoundException("Modifier not found");
    const blocked = rows.find((row) => row.products.length);
    if (blocked)
      throw new BadRequestException(
        `Qo'shimcha ${blocked.name} mahsulotga biriktirilgan; avval bog'lamani olib tashlang`,
      );
    await this.prisma.modifier.deleteMany({ where: { id: { in: uniqueIds }, tenantId } });
    return { deleted: true, count: uniqueIds.length, ids: uniqueIds };
  }

  private async assertCategory(id: string, tenantId: string): Promise<void> {
    const category = await this.prisma.category.findUnique({
      where: { id, tenantId },
      select: { id: true },
    });

    if (!category) {
      throw new NotFoundException("Category not found");
    }
  }

  private async assertValidCategoryParent(
    categoryId: string | null,
    parentId: string | null,
    branchId: string | null,
    tenantId: string,
  ): Promise<void> {
    if (!parentId) {
      return;
    }
    if (parentId === categoryId) {
      throw new BadRequestException("Kategoriya o'ziga ota bo'la olmaydi");
    }

    let parent = await this.prisma.category.findUnique({
      where: { id: parentId, tenantId },
      select: { id: true, parentId: true, branchId: true },
    });

    if (!parent) {
      throw new BadRequestException("Ota kategoriya topilmadi");
    }
    if (parent.branchId !== null && parent.branchId !== branchId) {
      throw new BadRequestException("Ota kategoriya boshqa filialga tegishli");
    }

    const visited = new Set<string>();
    while (parent) {
      if (parent.id === categoryId || visited.has(parent.id)) {
        throw new BadRequestException(
          "Kategoriya daraxtida aylana hosil qilib bo'lmaydi",
        );
      }
      visited.add(parent.id);
      if (!parent.parentId) {
        return;
      }
      parent = await this.prisma.category.findUnique({
        where: { id: parent.parentId, tenantId },
        select: { id: true, parentId: true, branchId: true },
      });
    }
  }

  private async assertProduct(id: string): Promise<void> {
    const product = await this.prisma.product.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!product) {
      throw new NotFoundException("Product not found");
    }
  }

  private async syncProductBundleItems(
    tx: Prisma.TransactionClient,
    bundleProductId: string,
    items: NonNullable<CreateProductDto["bundleItems"]>,
  ): Promise<void> {
    const existing = await tx.productBundleItem.findMany({
      where: { bundleProductId },
      select: { id: true, componentProductId: true, componentVariantId: true },
    });
    const existingById = new Map(existing.map((item) => [item.id, item]));

    for (const item of items) {
      if (item.id && !existingById.has(item.id)) {
        throw new BadRequestException(
          "Set tarkibidagi qator bu mahsulotga tegishli emas",
        );
      }
    }

    const links = items.map(item => {
      const previous = item.id ? existingById.get(item.id) : undefined;
      const productId = item.componentProductId === undefined ? previous?.componentProductId ?? null : item.componentProductId;
      const variantId = item.componentVariantId === undefined
        ? (productId === previous?.componentProductId ? previous.componentVariantId : null)
        : item.componentVariantId;
      return { productId, variantId, changed: productId !== (previous?.componentProductId ?? null) || variantId !== (previous?.componentVariantId ?? null) };
    });
    const componentProductIds = links
      .filter(({ changed }) => changed)
      .map(({ productId }) => productId)
      .filter((value): value is string => Boolean(value));
    if (componentProductIds.includes(bundleProductId)) {
      throw new BadRequestException(
        "Set o'zini tarkibiy mahsulot qilib ololmaydi",
      );
    }
    if (componentProductIds.length) {
      const bundle = await tx.product.findUniqueOrThrow({ where: { id: bundleProductId }, select: { branchId: true, tenantId: true } });
      const found = await tx.product.findMany({
        where: {
          tenantId: bundle.tenantId,
          id: { in: [...new Set(componentProductIds)] },
          OR: [{ branchId: null }, ...(bundle.branchId ? [{ branchId: bundle.branchId }] : [])],
        },
        select: { id: true },
      });
      if (found.length !== new Set(componentProductIds).size) {
        throw new BadRequestException(
          "Set tarkibidagi mahsulotlardan biri topilmadi",
        );
      }
    }

    const variantLinks = links.filter(link => link.changed && link.variantId !== null);
    if (variantLinks.length) {
      const variants = await tx.productVariant.findMany({
        where: { id: { in: variantLinks.flatMap(({ variantId }) => variantId ? [variantId] : []) }, isAvailable: true },
        select: { id: true, productId: true },
      });
      const ownerByVariant = new Map(variants.map(variant => [variant.id, variant.productId]));
      if (variantLinks.some(({ productId, variantId }) => !productId || !variantId || ownerByVariant.get(variantId) !== productId)) {
        throw new BadRequestException("Set uchun tanlangan variant shu mahsulotga tegishli emas yoki sotuvda yo‘q");
      }
    }

    for (const [index, item] of items.entries()) {
      const link = links[index]!;
      const data = {
        componentCode: item.componentCode.trim().toUpperCase(),
        componentName: item.componentName.trim(),
        componentProductId: link.productId,
        componentVariantId: link.variantId,
        quantity: new Prisma.Decimal(item.quantity),
        unitLabel: item.unitLabel?.trim() || null,
        sortOrder: item.sortOrder ?? index,
      };

      if (item.id) {
        await tx.productBundleItem.update({
          where: { id: item.id },
          data,
        });
      } else {
        await tx.productBundleItem.create({
          data: { bundleProductId, ...data },
        });
      }
    }

    const retainedIds = items.flatMap((item) => (item.id ? [item.id] : []));
    await tx.productBundleItem.deleteMany({
      where: {
        bundleProductId,
        ...(retainedIds.length ? { id: { notIn: retainedIds } } : {}),
      },
    });
  }

  private createCode(value: string): string {
    const slug = value
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");

    return `${slug || "ITEM"}_${Date.now().toString(36).toUpperCase()}`;
  }

  private unavailableProductWhere(branchId?: string): Prisma.ProductWhereInput {
    if (!branchId) {
      return {};
    }

    return {
      NOT: {
        branchAvailabilities: {
          some: {
            branchId,
            status: { in: ["OUT_OF_STOCK", "UNAVAILABLE"] },
          },
        },
      },
    };
  }
}
