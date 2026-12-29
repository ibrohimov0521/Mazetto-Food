import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  ValidateIf,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";

export class CreateCategoryDto {
  @IsOptional()
  @IsString()
  branchId?: string;

  @IsString()
  @MaxLength(80)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsString()
  image?: string;

  /*
   * Ota kategoriya. `Category.parentId` sxemada bor va `listCategories`
   * uni qaytaradi, lekin DTO qabul qilmagani uchun quyi kategoriyalarni
   * boshqarib bo'lmasdi.
   */
  @IsOptional()
  @IsString()
  parentId?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  sortOrder = 0;
}

export class UpdateCategoryDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsString()
  image?: string;

  /* `null` — ota kategoriyadan ajratish (yuqori darajaga ko'tarish). */
  @IsOptional()
  @IsString()
  parentId?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class MiniCategoryDto {
  @IsString()
  @MaxLength(80)
  name!: string;

  @IsInt()
  @Min(0)
  @Max(9999)
  sortOrder!: number;
}

export class ProductVariantDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsString()
  @MaxLength(80)
  name!: string;

  @IsNumber()
  @Min(0)
  price!: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  costPrice?: number;

  @IsOptional()
  @IsBoolean()
  isDefault = false;
}

export class ProductModifierDto {
  @IsString()
  modifierId!: string;

  /*
   * GURUH SOZLAMALARI.
   *
   * `ProductModifier` jadvali bu maydonlarni SAQLAYDI va
   * `GET /menu/products/:id` ularni QAYTARADI, lekin DTO ularni qabul
   * qilmagani uchun admin paneldan o'zgartirib bo'lmasdi — mahsulot
   * saqlanganda hammasi standart qiymatga tushib ketardi.
   *
   * Yuborilmasa, mavjud qiymat o'zgarmaydi (qarang `menu.service`).
   */
  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(20)
  minSelect?: number;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(20)
  maxSelect?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  sortOrder?: number;
}

export class ProductBundleItemDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsString()
  @MaxLength(100)
  componentCode!: string;

  @IsString()
  @MaxLength(100)
  componentName!: string;

  @IsOptional()
  @IsString()
  componentProductId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  componentVariantId?: string | null;

  @Type(() => Number)
  @IsNumber()
  @Min(0.001)
  quantity!: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  unitLabel?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  sortOrder?: number;
}

export class CreateProductDto {
  @IsOptional()
  @IsString()
  branchId?: string;

  @IsString()
  categoryId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  miniCategoryId?: string | null;

  @IsString()
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsString()
  image?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  preparationTime?: number;

  @IsOptional()
  @IsBoolean()
  isRecommended?: boolean;

  @IsOptional()
  @IsBoolean()
  isCombo?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsIn(["KITCHEN", "BAR", "RECEIPT", "NONE"])
  printerRouting?: "KITCHEN" | "BAR" | "RECEIPT" | "NONE";

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProductVariantDto)
  variants?: ProductVariantDto[];

  @IsOptional()
  @IsBoolean()
  confirmFreePrice?: boolean;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProductModifierDto)
  modifiers?: ProductModifierDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ProductBundleItemDto)
  bundleItems?: ProductBundleItemDto[];
}

/** Narrow quick-edit contract: no pricing, variants, modifiers or order data. */
export class QuickEditProductDto {
  @IsISO8601({ strict: true })
  expectedUpdatedAt!: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MaxLength(100)
  name?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  isRecommended?: boolean;

  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(2147483647)
  sortOrder?: number;
}

export class UpdateProductDto {
  @IsOptional()
  @IsISO8601({ strict: true })
  expectedUpdatedAt?: string;

  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  miniCategoryId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsString()
  image?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0)
  preparationTime?: number;

  @IsOptional()
  @IsBoolean()
  isRecommended?: boolean;

  @IsOptional()
  @IsBoolean()
  isCombo?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsIn(["KITCHEN", "BAR", "RECEIPT", "NONE"])
  printerRouting?: "KITCHEN" | "BAR" | "RECEIPT" | "NONE";

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProductVariantDto)
  variants?: ProductVariantDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProductModifierDto)
  modifiers?: ProductModifierDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ProductBundleItemDto)
  bundleItems?: ProductBundleItemDto[];
}

export class CreateModifierDto {
  @IsString()
  @MaxLength(80)
  name!: string;

  @IsNumber()
  @Min(0)
  price!: number;

  /*
   * `description`, `sortOrder` va `isActive` YARATISHDA ham qabul
   * qilinadi. Ilgari faqat nom va narx olinardi, ya'ni admin panel
   * har yangi modifikatordan keyin ikkinchi PATCH yuborishga majbur
   * bo'lardi — va shu ikki so'rov orasida modifikator noto'g'ri
   * tartibda ko'rinardi.
   */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateModifierDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  /* `Modifier.description` sxemada bor, lekin DTO uni qabul qilmasdi. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  price?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0)
  sortOrder?: number;
}
