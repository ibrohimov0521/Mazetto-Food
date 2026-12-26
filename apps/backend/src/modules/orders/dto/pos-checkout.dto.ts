import { OrderType } from "@prisma/client";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  Matches,
  Min,
  ValidateNested,
  ValidateIf,
} from "class-validator";
import { MAX_POS_DELIVERY_FEE, POS_DELIVERY_FEE_LIMIT_MESSAGE } from "../pos-delivery-limit";
import { OrderItemModifierDto } from "./order-item.dto";

export class PosCheckoutItemDto {
  @IsString()
  productId!: string;

  @IsOptional()
  @IsString()
  variantId?: string;

  @IsNumber()
  @IsPositive()
  @Max(99)
  quantity!: number;

  /** One item's base unit price in whole so'm; modifiers are still priced by the server. */
  @ValidateIf((_item, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(999_999_999)
  unitPriceOverride?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => OrderItemModifierDto)
  modifiers?: OrderItemModifierDto[];

  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;
}

/*
 * Kassadagi bitta to'lov bo'lagi ("tender").
 *
 * Nima uchun kod bilan, id bilan emas: kassa ekrani filialning sozlangan
 * usullarini KOD bo'yicha biladi ("CASH", "CARD", ...), id esa filialga
 * qarab farq qiladi. Usulni serverda `code` bo'yicha topish filialga xos
 * sozlamani ham hurmat qiladi (`orderBy: branchId desc`).
 */
export class PosCheckoutTenderDto {
  @IsString()
  @MaxLength(40)
  paymentMethodCode!: string;

  @IsNumber()
  @IsPositive()
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  transactionId?: string;
}

export class PosDeliveryDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsString()
  @MaxLength(32)
  phone!: string;

  @IsString()
  @MaxLength(500)
  address!: string;

  /** Last quoted tariff; the server still calculates and verifies the fee. */
  @IsInt()
  @Min(0)
  @Max(MAX_POS_DELIVERY_FEE, { message: POS_DELIVERY_FEE_LIMIT_MESSAGE })
  expectedFee!: number;

  // Absent on legacy terminals, which continue to use the current tariff.
  @ValidateIf((_dto, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(MAX_POS_DELIVERY_FEE, { message: POS_DELIVERY_FEE_LIMIT_MESSAGE })
  manualFee?: number;
}

export class CreatePosCheckoutDto {
  @IsString()
  @MaxLength(160)
  idempotencyKey!: string;

  /** Display sequence printed by the desktop while it is disconnected. */
  @IsOptional()
  @IsInt()
  @Min(1)
  offlineDisplayOrderSequence?: number;

  /** Tashkent calendar date when the terminal printed the offline number. */
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  offlineDisplayOrderDate?: string;

  /** Terminal-bound label printed locally during an offline sale. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  offlineDisplayOrderNumber?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(80)
  @ValidateNested({ each: true })
  @Type(() => PosCheckoutItemDto)
  items!: PosCheckoutItemDto[];

  /*
   * Buyurtma turi. Berilmasa `TAKEAWAY` — eski kassa mijozi bu maydonni
   * yubormaydi va uning xatti-harakati o'zgarmasligi kerak.
   */
  @IsOptional()
  @IsEnum(OrderType)
  type?: OrderType;

  @ValidateIf((_dto, value) => value !== undefined)
  @ValidateNested()
  @Type(() => PosDeliveryDto)
  delivery?: PosDeliveryDto;

  /** Zal buyurtmasi uchun ixtiyoriy; boshqa turlarda qabul qilinmaydi. */
  @IsOptional()
  @IsString()
  tableId?: string;

  /** Dine-in pays at exit; delivery pays on handover by the assigned courier. */
  @IsOptional()
  @IsBoolean()
  payLater?: boolean;

  /** Display-only estimate for a queued offline order; never used for billing. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  offlineEstimatedTotal?: number;

  /*
   * Mijoz bergan naqd pul. FAQAT qaytimni hisoblash uchun — bu summa
   * daromad sifatida yozilmaydi, yozilgani buyurtma summasi bo'ladi.
   *
   * Ilgari majburiy edi va kassani naqd bilan chegaralab qo'yardi. Endi
   * ixtiyoriy: naqd bo'lagi bo'lmagan to'lovda (karta, Click) mantiqiy
   * ma'nosi yo'q.
   */
  @IsOptional()
  @IsNumber()
  @Min(0)
  cashReceived?: number;

  /*
   * To'lov bo'laklari. Berilmasa eski yo'l ishlaydi: butun summa naqd.
   *
   * Yuqori chegara 4 — kassada to'rttadan ortiq usulni aralashtirish
   * amalda uchramaydi va har bo'lak alohida `Payment` yozuvi yaratadi.
   */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => PosCheckoutTenderDto)
  payments?: PosCheckoutTenderDto[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
