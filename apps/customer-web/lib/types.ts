import type { DeliveryMapTier } from "./delivery-radius.mjs";
import type { CatalogMiniCategory } from "../../../packages/ui/src/catalog-category-icon";

export type Branch = {
  id: string;
  code?: string;
  name: string;
  address?: string | null;
  phone?: string | null;
  coordinates?: { latitude: number; longitude: number } | null;
  deliveryTiers?: DeliveryMapTier[] | null;
  deliveryMaxKm?: number | null;
  isOpen?: boolean;
  acceptsOrders?: boolean;
  deliveryEnabled?: boolean;
  pickupEnabled?: boolean;
  temporarilyClosed?: boolean;
  workingHours?: {
    dayOfWeek: string;
    opensAt?: string | null;
    closesAt?: string | null;
    isClosed: boolean;
  }[];
};

export type Category = {
  id: string;
  code?: string;
  name: string;
  description?: string | null;
  imageUrl?: string | null;
  miniCategories?: CatalogMiniCategory[];
};

export type ProductVariant = {
  id: string;
  code?: string;
  name: string;
  sellingPrice: string;
  isDefault: boolean;
};

export type ModifierLink = {
  isRequired?: boolean;
  minSelect?: number;
  maxSelect?: number | null;
  modifier: {
    id: string;
    code?: string;
    name: string;
    description?: string | null;
    imageUrl?: string | null;
    price: string;
  };
};

export type Product = {
  id: string;
  branchId?: string | null;
  code?: string;
  categoryId: string;
  miniCategoryId?: string | null;
  name: string;
  description?: string | null;
  imageUrl?: string | null;
  sellingPrice: string;
  preparationTime?: number | null;
  isRecommended?: boolean;
  isCombo?: boolean;
  category?: { id: string; code?: string; name: string } | null;
  variants: ProductVariant[];
  modifiers: ModifierLink[];
};

export type HomepageHeroSlide = {
  id: string;
  title: string;
  subtitle?: string | null;
  imageUrl?: string | null;
  mobileImageUrl?: string | null;
  ctaLabel?: string | null;
  targetUrl?: string | null;
  badge?: string | null;
  sortOrder: number;
  product?: Pick<Product, "id" | "name" | "imageUrl" | "sellingPrice" | "preparationTime" | "isCombo"> | null;
};

export type HomepagePromotion = {
  id: string;
  title: string;
  description?: string | null;
  imageUrl?: string | null;
  mobileImageUrl?: string | null;
  ctaLabel?: string | null;
  targetUrl?: string | null;
  badge?: string | null;
  discountPercent?: string | null;
  promotionalPrice?: string | null;
  sortOrder: number;
  product?: Pick<Product, "id" | "name" | "imageUrl" | "sellingPrice" | "preparationTime" | "isCombo"> | null;
  category?: Pick<Category, "id" | "name" | "imageUrl"> | null;
};

export type HomepageSectionLists = Partial<Record<"categories" | "recommended" | "popular" | "combos", string[]>>;

export type CustomerHome = {
  sections?: HomepageSectionLists;
  heroSlides: HomepageHeroSlide[];
  promotions: HomepagePromotion[];
};
