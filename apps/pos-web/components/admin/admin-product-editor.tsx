"use client";

import { SearchInput } from "../ui/search-input";

import { Plus, Trash2 } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useRef, useState } from "react";
import { apiFetch, SessionExpiredError } from "../../lib/api";
import { useApiResource } from "../../lib/use-api-resource";
import { hasPermission } from "../../lib/auth";
import { formatMoney } from "../../lib/order-display";
import { productImage } from "../../lib/media";
import { useAuth } from "../auth/auth-provider";
import { Badge } from "../admin-ui/badge";
import { Button, ButtonLink } from "../admin-ui/button";
import { Card, CardBody, CardHeader } from "../admin-ui/card";
import { ErrorState, SkeletonRows } from "../admin-ui/feedback";
import {
  Checkbox,
  focusFirstInvalidField,
  FormField,
  Select,
  Textarea,
  TextInput,
} from "../admin-ui/form";
import { Icon } from "../admin-ui/icon";
import { Modal } from "../admin-ui/modal";
import { ImageDropzone } from "../admin-ui/image-dropzone";
import { useToast } from "../admin-ui/toast";
import { AddonIcon } from "../addon-icon";
import { CatalogPicker, CatalogPickerField, type PickerCategory, type PickerItem } from "./catalog-picker";
import { catalogVisibilityLabel } from "./people-branch-labels";
import { productDraftSnapshot } from "./product-draft-state.mjs";
import styles from "./product-editor-layout.module.css";

/*
 * Mahsulot tahrirlash — katalog 2-bosqichi.
 *
 * Oldingi editor faqat BITTA standart variantni tahrirlardi ("Asosiy" nomi
 * qattiq yozilgan edi) va modifier'larni umuman yubormasdi, garchi backend
 * `POST/PATCH /menu/products` da `variants[]` va `modifiers[]` ni allaqachon
 * qabul qilsa ham. Ya'ni ko'p variantli mahsulot va modifier biriktirish
 * admin paneldan mumkin emas edi.
 *
 * Endi qo'shildi:
 *   - ko'p variant: qo'shish, o'chirish, narx/tannarx, standart tanlash
 *   - modifier biriktirish (katalogdan tanlash)
 *   - filial bo'yicha mavjudlik
 *
 * Set tarkibi mahsulot bilan bir tranzaksiyada boshqariladi.
 */

type Category = PickerCategory;
type Branch = { id: string; code: string; name: string };

type Variant = {
  id?: string;
  code?: string;
  name: string;
  sellingPrice: string;
  costPrice?: string | null;
  isDefault: boolean;
  isAvailable?: boolean;
  sortOrder?: number;
};

type Modifier = {
  id: string;
  code: string;
  name: string;
  price: string;
  imageUrl?: string | null;
  isActive: boolean;
  _count?: { products: number };
};

type BundleItem = {
  id?: string;
  componentCode: string;
  componentName: string;
  componentProductId?: string | null;
  componentVariantId?: string | null;
  quantity: string;
  unitLabel?: string | null;
  sortOrder?: number;
};

type ProductOption = PickerItem & { code: string; variants?: Variant[] };

type AvailabilityStatus = "AVAILABLE" | "OUT_OF_STOCK" | "UNAVAILABLE";
type ProductPrinterRouting = "KITCHEN" | "BAR" | "RECEIPT" | "NONE";

type BranchAvailability = {
  id: string;
  branchId: string;
  status: AvailabilityStatus;
  reason?: string | null;
  branch?: { id: string; code: string; name: string } | null;
};

type Product = {
  id: string;
  categoryId: string;
  miniCategoryId?: string | null;
  code: string;
  name: string;
  description?: string | null;
  imageUrl?: string | null;
  preparationTime?: number | null;
  sellingPrice: string;
  isAvailable: boolean;
  isRecommended: boolean;
  isCombo: boolean;
  printerRouting?: ProductPrinterRouting;
  sortOrder: number;
  catalogVisibility: "CANONICAL" | "LEGACY" | "CUSTOM" | "INTERNAL";
  variants: Variant[];
  modifiers?: {
    isRequired?: boolean;
    minSelect?: number | null;
    maxSelect?: number | null;
    sortOrder?: number;
    modifier: Modifier;
  }[];
  bundleItems?: (BundleItem & {
    componentProduct?: ProductOption | null;
  })[];
  branchAvailabilities?: BranchAvailability[];
};

const availabilityLabels: Record<AvailabilityStatus, string> = {
  AVAILABLE: "Mavjud",
  OUT_OF_STOCK: "Tugagan",
  UNAVAILABLE: "Yopilgan",
};

function availabilityTone(status: AvailabilityStatus) {
  if (status === "AVAILABLE") return "success" as const;
  if (status === "OUT_OF_STOCK") return "warning" as const;
  return "danger" as const;
}

type FieldErrors = Record<string, string>;

type ModifierRule = {
  isRequired: boolean;
  minSelect: string;
  maxSelect: string;
};

type ProductFormState = {
  name: string;
  description: string;
  categoryId: string;
  miniCategoryId: string;
  image: string;
  preparationTime: string;
  isActive: boolean;
  isRecommended: boolean;
  sortOrder: string;
  isCombo: boolean;
  printerRouting: ProductPrinterRouting;
};

export function AdminProductEditor({ productId }: { productId?: string }) {
  const router = useRouter();
  const { user } = useAuth();
  const { showToast } = useToast();
  const canEdit = hasPermission(user, "MENU_EDIT");
  const canEditBranchAvailability =
    canEdit && hasPermission(user, "BRANCH_EDIT");

  /*
   * YARATILGAN ID NI USHLAB TURISH — takroriy mahsulot xatosi.
   *
   * Ilgari muvaffaqiyatli POST dan keyin `window.history.replaceState`
   * chaqirilardi. U manzil satrini o'zgartiradi, lekin Next router'ga
   * hech narsa demaydi: `useParams` dan kelayotgan `productId` propi
   * `undefined` bo'lib qolardi, ya'ni `isNew` ROST bo'lib turardi va
   * ikkinchi "Saqlash" YANA POST yuborib, ikkinchi mahsulot yaratardi.
   * Shu bilan birga sahifa sarlavhasi "Yangi" bo'lib turardi va filial
   * mavjudligi kartochkasi (u `productId` ga bog'liq) ko'rinmasdi.
   *
   * Endi: id darhol holatga yoziladi (shu render'dan boshlab PATCH ishlaydi)
   * VA `router.replace` haqiqiy navigatsiyani bajaradi, ya'ni route, param
   * va sahifa sarlavhasi ham yangilanadi.
   */
  const [createdId, setCreatedId] = useState<string | null>(null);
  const effectiveId = productId ?? createdId;
  const isNew = !effectiveId;

  const formRef = useRef<HTMLFormElement>(null);
  const [variants, setVariants] = useState<Variant[]>([]);
  const [confirmFreePrice, setConfirmFreePrice] = useState(false);
  const [bundleItems, setBundleItems] = useState<BundleItem[]>([]);
  const [bundlePickerOpen, setBundlePickerOpen] = useState(false);
  const [selectedModifierIds, setSelectedModifierIds] = useState<string[]>([]);
  const [modifierRules, setModifierRules] = useState<
    Record<string, ModifierRule>
  >({});
  const [isSaving, setIsSaving] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [baseline, setBaseline] = useState("");
  const [discardTarget, setDiscardTarget] = useState<string | null>(null);
  const [isImageOpen, setIsImageOpen] = useState(false);
  const [isScrolling, setIsScrolling] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [branchOverrides, setBranchOverrides] = useState<Record<string, AvailabilityStatus>>({});
  const modifierOrderRef = useRef<string[]>([]);
  const savingRef = useRef(false);
  const branchSavingRef = useRef(false);
  const [isSavingBranch, setIsSavingBranch] = useState(false);
  const [modifierQuery, setModifierQuery] = useState("");
  /** Saqlangan variantni olib tashlash tasdiqlanadi — u saqlashda yopiladi. */
  const [pendingVariantRemoval, setPendingVariantRemoval] = useState<
    number | null
  >(null);
  const [form, setForm] = useState<ProductFormState>({
    name: "",
    description: "",
    categoryId: "",
    miniCategoryId: "",
    image: "",
    preparationTime: "10",
    isActive: true,
    isRecommended: false,
    sortOrder: "0",
    isCombo: false,
    printerRouting: "KITCHEN",
  });

  /*
   * Yuklash va FORMANI URUG'LANTIRISH ataylab ajratilgan: hook faqat
   * serverdan kelgan xom ma'lumotni beradi, forma esa quyidagi effektda
   * to'ldiriladi. Aks holda har qayta yuklash foydalanuvchi kiritgan
   * o'zgarishlarni bosib ketardi.
   */
  const {
    data,
    isLoading,
    error,
    reload: load,
  } = useApiResource(
    async () => {
      const [nextCategories, nextModifiers, nextProducts] = await Promise.all([
        apiFetch<Category[]>("/menu/categories?includeInactive=true"),
        apiFetch<Modifier[]>("/menu/modifiers?includeInactive=true"),
        apiFetch<ProductOption[]>("/menu/products?includeInactive=true"),
      ]);
      const nextBranches = canEditBranchAvailability
        ? await apiFetch<Branch[]>("/branches")
        : [];
      const nextProduct = effectiveId
        ? await apiFetch<Product>(`/menu/products/${effectiveId}`)
        : null;

      return {
        categories: nextCategories,
        modifiers: nextModifiers,
        products: nextProducts,
        branches: nextBranches,
        product: nextProduct,
      };
    },
    [canEditBranchAvailability, effectiveId],
    "Forma ma'lumotlarini yuklab bo'lmadi.",
  );
  const categories = data?.categories ?? [];
  const miniCategories = categories.find((category) => category.id === form.categoryId)?.miniCategories;
  const modifierCatalog = data?.modifiers ?? [];
  const productOptions = (data?.products ?? []).filter(option => option.id !== effectiveId);
  const usedBundleCodes = new Set(bundleItems.map(item => item.componentCode.trim().toUpperCase()));
  const productOptionById = new Map(productOptions.map(option => [option.id, option]));
  const unlinkedBundleCount = bundleItems.filter((item) => {
    const option = item.componentProductId ? productOptionById.get(item.componentProductId) : undefined;
    if (!option) return true;
    const variants = option.variants ?? [];
    if (item.componentVariantId) return !variants.some(variant => variant.id === item.componentVariantId && variant.isAvailable !== false);
    return variants.length > 1 || (variants.length === 1 && (!variants[0]?.isDefault || variants[0]?.isAvailable === false));
  }).length;
  const bundleChoices = productOptions.filter(option =>
    !usedBundleCodes.has(option.code.trim().toUpperCase()) &&
    !bundleItems.some(item => item.componentProductId === option.id),
  );
  const bundleChoicesById = new Map(bundleChoices.map(option => [option.id, option]));
  const branches = data?.branches ?? [];
  const product = data?.product ?? null;

  const modifierNeedle = modifierQuery.trim().toLowerCase();
  const visibleModifiers = modifierNeedle
    ? modifierCatalog.filter(
        (modifier) =>
          modifier.name.toLowerCase().includes(modifierNeedle) ||
          modifier.code.toLowerCase().includes(modifierNeedle),
      )
    : modifierCatalog;

  useEffect(() => {
    if (!data) return;

    const nextProduct = data.product;

    setErrors({});

    if (!nextProduct) {
      setConfirmFreePrice(false);
      const nextVariants: Variant[] = [
        { name: "Asosiy", sellingPrice: "", isDefault: true },
      ];

      setVariants(nextVariants);
      setForm((current) => {
        const nextForm = {
          ...current,
          categoryId: data.categories[0]?.id ?? "",
        };
        setBaseline(productDraftSnapshot(nextForm, nextVariants, [], {}, []));
        return nextForm;
      });
      modifierOrderRef.current = [];
      setSelectedModifierIds([]);
      setModifierRules({});
      setBundleItems([]);
      return;
    }

    const nextVariants =
      nextProduct.variants.length > 0
        ? nextProduct.variants
        : [
            {
              name: "Asosiy",
              sellingPrice: nextProduct.sellingPrice,
              isDefault: true,
            },
          ];
    const nextModifierIds = (nextProduct.modifiers ?? []).map(
      (entry) => entry.modifier.id,
    );
    const nextModifierRules = Object.fromEntries(
      (nextProduct.modifiers ?? []).map((entry) => [
        entry.modifier.id,
        {
          isRequired: entry.isRequired ?? false,
          minSelect: String(entry.minSelect ?? 0),
          maxSelect:
            entry.maxSelect === null || entry.maxSelect === undefined
              ? ""
              : String(entry.maxSelect),
        },
      ]),
    );
    const nextForm: ProductFormState = {
      name: nextProduct.name,
      description: nextProduct.description ?? "",
      categoryId: nextProduct.categoryId,
      miniCategoryId: nextProduct.miniCategoryId ?? "",
      image: nextProduct.imageUrl ?? "",
      preparationTime: String(nextProduct.preparationTime ?? 10),
      isActive: nextProduct.isAvailable,
      isRecommended: nextProduct.isRecommended,
      sortOrder: String(nextProduct.sortOrder ?? 0),
      isCombo: nextProduct.isCombo,
      printerRouting:
        nextProduct.printerRouting === "RECEIPT" ||
        nextProduct.printerRouting === "NONE"
          ? nextProduct.printerRouting
          : "KITCHEN",
    };
    const nextBundleItems = (nextProduct.bundleItems ?? []).map((item) => ({
      ...(item.id ? { id: item.id } : {}),
      componentCode: item.componentCode,
      componentName: item.componentName,
      componentProductId: item.componentProduct?.id ?? null,
      componentVariantId: item.componentVariantId ?? null,
      quantity: String(item.quantity),
      unitLabel: item.unitLabel ?? "dona",
      ...(item.sortOrder !== undefined ? { sortOrder: item.sortOrder } : {}),
    }));

    setVariants(nextVariants);
    setBundleItems(nextBundleItems);
    modifierOrderRef.current = nextModifierIds;
    setSelectedModifierIds(nextModifierIds);
    setModifierRules(nextModifierRules);
    setForm(nextForm);
    setBaseline(
      productDraftSnapshot(
        nextForm,
        nextVariants,
        nextModifierIds,
        nextModifierRules,
        nextBundleItems,
      ),
    );
  }, [data]);

  const currentDraft = productDraftSnapshot(
    form, variants, selectedModifierIds, modifierRules, bundleItems,
  );
  const isDirty = canEdit && baseline !== "" && currentDraft !== baseline;
  const imageSrc = form.image.trim() ? productImage(form.image.trim()) : "";
  const editorHref = "/admin/products";

  /*
   * Saqlanmagan o'zgarish bilan sahifadan chiqishni ogohlantirish.
   * Bu brauzer/tab yopilishi va tashqi havolalarni qamrab oladi; ichki
   * "Bekor qilish" esa o'z tasdiqlash oynasini ko'rsatadi.
   */
  useEffect(() => {
    if (!isDirty) {
      return;
    }

    function warn(event: BeforeUnloadEvent): void {
      event.preventDefault();
      // Eski brauzerlar uchun: qaytarilgan qiymat dialogni majburlaydi.
      event.returnValue = "";
    }

    const guardBack = (event: Event) => {
      const { href } = (event as CustomEvent<{ href?: string }>).detail ?? {};
      if (!href || !href.startsWith("/admin/")) return;
      event.preventDefault();
      setDiscardTarget(href);
    };
    const guardLink = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey ||
          event.ctrlKey || event.altKey || event.shiftKey ||
          !(event.target instanceof Element)) return;
      const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!anchor || anchor.target && anchor.target !== "_self" || anchor.hasAttribute("download")) return;
      const target = new URL(anchor.href);
      if (target.origin !== window.location.origin ||
          (target.pathname === window.location.pathname && target.search === window.location.search)) return;
      if (!target.pathname.startsWith("/admin/")) return;
      event.preventDefault();
      setDiscardTarget(target.pathname + target.search + target.hash);
    };
    const guardTraversal = (event: Event) => {
      const navigation = event as Event & {
        navigationType?: string;
        destination?: { url: string };
      };
      if (!navigation.cancelable || navigation.navigationType !== "traverse" ||
          !navigation.destination) return;
      const target = new URL(navigation.destination.url);
      if (target.origin !== window.location.origin || !target.pathname.startsWith("/admin/") ||
          (target.pathname === window.location.pathname && target.search === window.location.search)) return;
      navigation.preventDefault();
      setDiscardTarget(target.pathname + target.search + target.hash);
    };

    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    window.addEventListener("beforeunload", warn);
    window.addEventListener("mazetto:admin-back", guardBack);
    document.addEventListener("click", guardLink, true);
    navigation?.addEventListener("navigate", guardTraversal);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("mazetto:admin-back", guardBack);
      document.removeEventListener("click", guardLink, true);
      navigation?.removeEventListener("navigate", guardTraversal);
    };
  }, [isDirty]);

  useEffect(() => {
    let stop: number | undefined;
    function onScroll(event: Event) {
      if (event.target !== document && event.target !== window &&
          (!(event.target instanceof Element) || !event.target.contains(formRef.current))) return;
      setIsScrolling(true);
      window.clearTimeout(stop);
      stop = window.setTimeout(() => setIsScrolling(false), 180);
    }
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.clearTimeout(stop);
    };
  }, []);

  function requestExit(href: string) {
    if (savingRef.current || isUploadingImage) return;
    if (isDirty) {
      setDiscardTarget(href);
      return;
    }
    router.push(href);
  }

  function updateVariant(index: number, patch: Partial<Variant>): void {
    setVariants((current) =>
      current.map((variant, position) =>
        position === index ? { ...variant, ...patch } : variant,
      ),
    );
  }

  /** Standart variant faqat bitta bo'lishi mumkin. */
  function makeDefault(index: number): void {
    setVariants((current) =>
      current.map((variant, position) => ({
        ...variant,
        isDefault: position === index,
      })),
    );
  }

  function addVariant(): void {
    setVariants((current) => [
      ...current,
      { name: "", sellingPrice: "", isDefault: current.length === 0 },
    ]);
  }

  function removeVariant(index: number): void {
    setVariants((current) => {
      const next = current.filter((_, position) => position !== index);

      // Standart variant o'chirilsa, birinchisi standart bo'ladi.
      if (next.length > 0 && !next.some((variant) => variant.isDefault)) {
        next[0] = { ...next[0]!, isDefault: true };
      }

      return next;
    });
  }

  function toggleModifier(modifierId: string): void {
    const isSelected = selectedModifierIds.includes(modifierId);

    if (!isSelected && !modifierOrderRef.current.includes(modifierId)) {
      modifierOrderRef.current = [...modifierOrderRef.current, modifierId];
    }
    setSelectedModifierIds((current) =>
      isSelected
        ? current.filter((id) => id !== modifierId)
        : modifierOrderRef.current.filter((id) => id === modifierId || current.includes(id)),
    );
    // Tombstone rules remain in the local draft so a mistaken uncheck can
    // be reversed without losing a required/min/max rule.
    if (!isSelected) {
      setModifierRules((current) => current[modifierId] ? current : {
        ...current,
        [modifierId]: { isRequired: false, minSelect: "0", maxSelect: "" },
      });
    }
  }

  function updateModifierRule(
    modifierId: string,
    patch: Partial<ModifierRule>,
  ): void {
    setModifierRules((current) => ({
      ...current,
      [modifierId]: {
        ...(current[modifierId] ?? {
          isRequired: false,
          minSelect: "0",
          maxSelect: "",
        }),
        ...patch,
      },
    }));
  }

  function updateBundleItem(index: number, patch: Partial<BundleItem>): void {
    setBundleItems((current) =>
      current.map((item, candidate) =>
        candidate === index ? { ...item, ...patch } : item,
      ),
    );
  }

  function addBundleItems(selected: ProductOption[] = []): void {
    const additions = selected.length ? selected : [null];
    setBundleItems(current => [
      ...current,
      ...additions.slice(0, 50 - current.length).map((option, index) => ({
        componentCode: option?.code ?? "",
        componentName: option?.name ?? "",
        componentProductId: option?.id ?? null,
        componentVariantId: null,
        quantity: "1",
        unitLabel: "dona",
        sortOrder: current.length + index,
      })),
    ]);
  }

  /*
   * Validatsiya INLINE.
   *
   * Ilgari har bir tekshiruv 5 soniyalik `danger` toast chiqarardi: xabar
   * qaysi maydon aybdorligini aytmasdi, maydon belgilanmasdi va matn
   * harakat qilishga ulgurmasdan yo'qolardi. Endi xato maydon yonida
   * turadi, `aria-invalid` qo'yiladi va birinchi noto'g'ri maydon
   * fokuslanadi. Toast faqat SERVER javobi uchun qoladi.
   */
  function validate(): FieldErrors {
    const next: FieldErrors = {};

    if (!form.name.trim()) {
      next.name = "Mahsulot nomi kiritilishi shart.";
    }

    if (!form.categoryId) {
      next.categoryId = "Kategoriya tanlanishi shart.";
    }

    const named = variants.filter((variant) => variant.name.trim());

    if (named.length === 0) {
      next["variant-0-name"] = "Kamida bitta variant nomi kerak.";
    }

    variants.forEach((variant, index) => {
      if (!variant.name.trim()) {
        return;
      }

      const price = Number(variant.sellingPrice);

      if (!variant.sellingPrice.trim() || !Number.isFinite(price) || price < 0) {
        next[`variant-${index}-price`] = "Narx kiritilishi shart.";
      } else if (isNew && price === 0 && !confirmFreePrice) {
        next[`variant-${index}-price`] = "0 so‘m narxini bepul mahsulot sifatida tasdiqlang.";
      }

      if (variant.costPrice != null && variant.costPrice !== "") {
        const cost = Number(variant.costPrice);

        if (!Number.isFinite(cost) || cost < 0) {
          next[`variant-${index}-cost`] =
            "Tannarx 0 yoki undan katta son bo'lishi kerak.";
        }
      }
    });

    if (named.length > 0 && !named.some((variant) => variant.isDefault)) {
      next.variantDefault = "Bitta variant standart deb belgilanishi kerak.";
    }

    if (form.isCombo && bundleItems.length === 0) {
      next.bundleItems = "Set tarkibiga kamida bitta mahsulot qo'shing.";
    }
    const bundleCodes = new Set<string>();
    bundleItems.forEach((item, index) => {
      const code = item.componentCode.trim().toUpperCase();
      const quantity = Number(item.quantity);
      if (!item.componentCode.trim()) {
        next[`bundle-${index}-code`] = "Tarkib kodi kiritilishi shart.";
      } else if (bundleCodes.has(code)) {
        next[`bundle-${index}-code`] = "Tarkib kodi takrorlanmasligi kerak.";
      }
      if (!item.componentName.trim()) {
        next[`bundle-${index}-name`] = "Mahsulot nomi kiritilishi shart.";
      }
      if (!Number.isFinite(quantity) || quantity <= 0) {
        next[`bundle-${index}-quantity`] = "Miqdor 0 dan katta bo'lishi kerak.";
      }
      if (code) bundleCodes.add(code);
    });

    selectedModifierIds.forEach((modifierId) => {
      const rule = modifierRules[modifierId];
      const minimum = Number(rule?.minSelect ?? 0);
      const maximum =
        rule?.maxSelect === "" || rule?.maxSelect === undefined
          ? null
          : Number(rule.maxSelect);

      if (!Number.isInteger(minimum) || minimum < 0 || minimum > 20) {
        next[`modifier-${modifierId}-min`] =
          "Eng kam tanlov 0 dan 20 gacha bo'lishi kerak.";
      }
      if (
        maximum !== null &&
        (!Number.isInteger(maximum) || maximum < 1 || maximum > 20)
      ) {
        next[`modifier-${modifierId}-max`] =
          "Eng ko'p tanlov 1 dan 20 gacha bo'lishi kerak.";
      }
      if (maximum !== null && minimum > maximum) {
        next[`modifier-${modifierId}-max`] =
          "Eng ko'p tanlov eng kamidan kichik bo'lmaydi.";
      }
      if (rule?.isRequired && minimum < 1) {
        next[`modifier-${modifierId}-min`] =
          "Majburiy qo'shimcha uchun eng kam tanlov kamida 1.";
      }
    });

    return next;
  }

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!isDirty || savingRef.current || isUploadingImage) return;

    const nextErrors = validate();
    setErrors(nextErrors);

    if (Object.keys(nextErrors).length > 0) {
      // Xato xabarlari render bo'lgandan KEYIN fokuslanadi.
      window.requestAnimationFrame(() =>
        focusFirstInvalidField(formRef.current),
      );
      return;
    }

    const cleanVariants = variants.filter((variant) => variant.name.trim());

    savingRef.current = true;
    setIsSaving(true);

    /*
     * `isActive` FAQAT PATCH da yuboriladi.
     *
     * `CreateProductDto` da bunday maydon yo'q, `main.ts` da esa
     * `forbidNonWhitelisted: true` — ya'ni uni POST bilan yuborish
     * "property isActive should not exist" degan 400 qaytarardi va YANGI
     * MAHSULOT UMUMAN YARATILMASDI. Backend yangi mahsulotni har holda
     * faol qiladi (`isAvailable: true`), shuning uchun yaratish formasida
     * bu bayroq ko'rsatilmaydi ham.
     */
    const body = {
      categoryId: form.categoryId,
      miniCategoryId: form.miniCategoryId || null,
      name: form.name.trim(),
      description: form.description.trim() || undefined,
      image: form.image.trim() || undefined,
      preparationTime: Number(form.preparationTime) || undefined,
      ...(isNew
        ? (confirmFreePrice && cleanVariants.some((variant) => Number(variant.sellingPrice) === 0)
            ? { confirmFreePrice: true }
            : {})
        : { isActive: form.isActive }),
      isRecommended: form.isRecommended,
      isCombo: form.isCombo,
      sortOrder: Number(form.sortOrder) || 0,
      printerRouting: form.printerRouting,
      variants: cleanVariants.map((variant) => ({
        ...(variant.id ? { id: variant.id } : {}),
        name: variant.name.trim(),
        price: Number(variant.sellingPrice),
        ...(variant.costPrice != null && variant.costPrice !== ""
          ? { costPrice: Number(variant.costPrice) }
          : {}),
        isDefault: variant.isDefault,
      })),
      modifiers: selectedModifierIds.map((modifierId, sortOrder) => {
        const rule = modifierRules[modifierId];
        return {
          modifierId,
          isRequired: rule?.isRequired ?? false,
          minSelect: Number(rule?.minSelect ?? 0),
          ...(rule?.maxSelect ? { maxSelect: Number(rule.maxSelect) } : {}),
          sortOrder,
        };
      }),
      bundleItems: form.isCombo
        ? bundleItems.map((item, sortOrder) => ({
            ...(item.id ? { id: item.id } : {}),
            componentCode: item.componentCode.trim(),
            componentName: item.componentName.trim(),
            componentProductId: item.componentProductId || null,
            componentVariantId: item.componentVariantId || null,
            quantity: Number(item.quantity),
            unitLabel: item.unitLabel?.trim() || null,
            sortOrder,
          }))
        : [],
    };

    try {
      const saved = isNew
        ? await apiFetch<Product>("/menu/products", {
            method: "POST",
            body: JSON.stringify(body),
          })
        : await apiFetch<Product>(`/menu/products/${effectiveId}`, {
            method: "PATCH",
            body: JSON.stringify(body),
          });

      setBaseline(currentDraft);
      showToast("Mahsulot saqlandi.", "success");

      if (isNew) {
        /*
         * Tartib muhim: `setCreatedId` SHU render'dan keyin `isNew` ni
         * YOLG'ON qiladi, ya'ni `router.replace` tugashini kutmasdan ham
         * ikkinchi bosish PATCH yuboradi. `router.replace` esa route,
         * `useParams` va sahifa sarlavhasini haqiqatan almashtiradi.
         */
        setCreatedId(saved.id);
        router.replace(`/admin/products/${saved.id}`);
        return;
      }

      await load();
    } catch (caught) {
      if (caught instanceof SessionExpiredError) {
        return;
      }

      showToast(
        caught instanceof Error ? caught.message : "Saqlab bo'lmadi.",
        "danger",
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  async function setBranchAvailability(
    branchId: string,
    status: AvailabilityStatus,
  ): Promise<void> {
    if (!effectiveId || branchSavingRef.current) {
      return;
    }

    branchSavingRef.current = true;
    setIsSavingBranch(true);
    try {
      await apiFetch(`/branches/${branchId}/product-availability`, {
        method: "PATCH",
        body: JSON.stringify({ productId: effectiveId, status }),
      });
      setBranchOverrides((current) => ({ ...current, [branchId]: status }));
      showToast("Filial mavjudligi yangilandi.", "success");
    } catch (caught) {
      if (caught instanceof SessionExpiredError) {
        return;
      }

      showToast(
        caught instanceof Error ? caught.message : "O'zgartirib bo'lmadi.",
        "danger",
      );
    } finally {
      branchSavingRef.current = false;
      setIsSavingBranch(false);
    }
  }

  if (isLoading) {
    return <SkeletonRows rows={10} />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void load()} />;
  }

  return (
    <form className={`${styles.editor} space-y-3`} onSubmit={save} ref={formRef}>
      <nav aria-label="Mahsulot formasi bo‘limlari" className={styles.sectionNav} data-admin-product-section-nav>
        {[
          ["product-details", "Asosiy ma’lumot"],
          ["product-prices", "Narx va variantlar"],
          ["product-addons", "Qo‘shimchalar"],
          ["product-visibility", "Ko‘rinish"],
        ].map(([id, label]) => (
          <a key={id} href={"#" + id} onClick={(event) => { event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" }); }} className="flex min-h-11 items-center justify-center rounded-mz-control border border-mz-border bg-mz-surface px-3 text-center text-[13px] leading-tight font-semibold text-mz-text hover:bg-mz-surface-sunken sm:text-sm">{label}</a>
        ))}
      </nav>
      <fieldset className="contents" disabled={!canEdit || isSaving}>
        <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(15rem,19rem)]">
          <div className="grid min-w-0 gap-3">
            <Card id="product-details" className="scroll-mt-20">
              <CardHeader title="Asosiy ma'lumot" />
              <CardBody className={styles.mainFields ?? ""}>
                <div className={styles.nameField}>
                <FormField
                  label="Nomi"
                  required
                  {...(errors.name ? { error: errors.name } : {})}
                >
                  {(props) => (
                    <TextInput
                      {...props}
                      required
                      value={form.name}
                      onChange={(event) =>
                        setForm({ ...form, name: event.target.value })
                      }
                    />
                  )}
                </FormField>
                </div>

                <div className={styles.descriptionField}>
                <FormField label="Tavsif">
                  {(props) => (
                    <Textarea
                      {...props}
                      className={styles.descriptionInput}
                      rows={3}
                      value={form.description}
                      onChange={(event) =>
                        setForm({ ...form, description: event.target.value })
                      }
                    />
                  )}
                </FormField>
                </div>

                <div className={styles.groupFields}>
                  <FormField
                    label="Kategoriya"
                    required
                    {...(errors.categoryId ? { error: errors.categoryId } : {})}
                  >
                    {(props) => (
                      <Select
                        {...props}
                        required
                        value={form.categoryId}
                        onChange={(event) =>
                          setForm({ ...form, categoryId: event.target.value, miniCategoryId: "" })
                        }
                      >
                        {categories.map((category) => (
                          <option key={category.id} value={category.id}>
                            {category.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </FormField>
                  {miniCategories?.length ? (
                    <FormField label="Mini kategoriya">
                      {(props) => (
                        <Select {...props} value={form.miniCategoryId}
                          onChange={(event) => setForm({ ...form, miniCategoryId: event.target.value })}>
                          <option value="">Faqat Barchasi ro&apos;yxatida</option>
                          {miniCategories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                        </Select>
                      )}
                    </FormField>
                  ) : null}
                  <FormField label="Tayyorlash (daq.)" hint="Daqiqalarda kiriting.">
                    {(props) => (
                      <TextInput
                        {...props}
                        className={styles.numericInput}
                        min={0}
                        type="number"
                        value={form.preparationTime}
                        onChange={(event) =>
                          setForm({
                            ...form,
                            preparationTime: event.target.value,
                          })
                        }
                      />
                    )}
                  </FormField>
                  <FormField label="Saralash tartibi">
                    {(props) => (
                      <TextInput
                        {...props}
                        className={styles.numericInput}
                        min={0}
                        type="number"
                        value={form.sortOrder}
                        onChange={(event) =>
                          setForm({ ...form, sortOrder: event.target.value })
                        }
                      />
                    )}
                  </FormField>
                  <FormField
                    hint="Ichimlik yoki oshxonada tayyorlanmaydigan mahsulot uchun faqat mijoz chekini tanlang."
                    label="Chop etish yo'nalishi"
                  >
                    {(props) => (
                      <Select
                        {...props}
                        value={form.printerRouting}
                        onChange={(event) =>
                          setForm({
                            ...form,
                            printerRouting: event.target
                              .value as ProductPrinterRouting,
                          })
                        }
                      >
                        <option value="KITCHEN">Oshxona cheki</option>
                        <option value="RECEIPT">Faqat mijoz cheki</option>
                        <option value="NONE">Chop etilmasin</option>
                      </Select>
                    )}
                  </FormField>
                </div>

                <div className={styles.imageField}>
                  <FormField hint="Yuklang yoki mavjud yo‘lni kiriting." label="Rasm manzili">
                    {(props) => (
                      <>
                        <ImageDropzone
                          disabled={isSaving || !canEdit}
                          imageProfile="product"
                          onUploaded={(url) => setForm((current) => ({ ...current, image: url }))}
                          onUploadStateChange={setIsUploadingImage}
                          showPreview={false}
                          value={imageSrc}
                        />
                        <div className={styles.imagePath}>
                          <TextInput
                            {...props}
                            placeholder="/products/lavash-big.webp"
                            value={form.image}
                            onChange={(event) => {
                              const image = event.target.value;
                              setForm((current) => ({ ...current, image }));
                            }}
                          />
                          {imageSrc ? (
                            <Button aria-haspopup="dialog" onClick={() => setIsImageOpen(true)} variant="ghost">
                              Rasmni kattalashtirish
                            </Button>
                          ) : null}
                        </div>
                      </>
                    )}
                  </FormField>
                </div>

                <div className={styles.flags}>
                  {/*
                  "Faol" FAQAT tahrirlashda: yaratish endpoint'i bu maydonni
                  qabul qilmaydi va mahsulotni har holda faol qiladi.
                  Ilgari u yaratish formasida ham turardi va hech narsaga
                  ta'sir qilmasdi (aslida so'rovni 400 bilan buzardi).
                */}
                  {isNew ? null : (
                    <Checkbox
                      boxed
                      checked={form.isActive}
                      description="Nofaol mahsulot menyuda va mijoz saytida ko'rinmaydi"
                      label="Faol"
                      onChange={(checked) =>
                        setForm({ ...form, isActive: checked })
                      }
                    />
                  )}
                  <Checkbox
                    boxed
                    checked={form.isRecommended}
                    label="Tavsiya qilingan"
                    onChange={(checked) =>
                      setForm({ ...form, isRecommended: checked })
                    }
                  />
                  <Checkbox
                    boxed
                    checked={form.isCombo}
                    description="Tarkibi mijozga ko'rsatiladi va buyurtma tarkibida saqlanadi"
                    label="Set mahsuloti"
                    onChange={(checked) =>
                      setForm({ ...form, isCombo: checked })
                    }
                  />
                </div>
                {isNew ? (
                  <p className="text-[13px] text-mz-text-muted">
                    Yangi mahsulot darhol faol bo&apos;ladi. Uni menyudan olish
                    saqlangandan keyin mumkin.
                  </p>
                ) : null}
              </CardBody>
            </Card>

            {form.isCombo || bundleItems.length > 0 ? (
              <Card>
                <CardHeader
                  actions={
                    <div className="flex flex-wrap gap-2">
                      <Button
                        disabled={!form.isCombo || isSaving || bundleItems.length >= 50}
                        onClick={() => addBundleItems()}
                        size="sm"
                        variant="ghost"
                      >
                        Qo‘lda kiritish
                      </Button>
                      <Button
                        aria-haspopup="dialog"
                        disabled={!form.isCombo || isSaving || bundleItems.length >= 50 || !bundleChoices.length}
                        onClick={() => setBundlePickerOpen(true)}
                        size="sm"
                        variant="secondary"
                      >
                        <Plus size={16} aria-hidden="true" />
                        Mahsulot qo‘shish
                      </Button>
                    </div>
                  }
                  description="Tarkibiy mahsulot, miqdor va o'lchov birligini kiriting."
                  title="Set tarkibi"
                />
                <CardBody className="grid gap-4">
                  {bundlePickerOpen ? (
                    <CatalogPicker
                      categories={categories}
                      items={bundleChoices}
                      maxSelection={50 - bundleItems.length}
                      onApply={ids => {
                        const selected: ProductOption[] = [];
                        const codes = new Set<string>();
                        for (const id of ids) {
                          const option = bundleChoicesById.get(id);
                          if (!option) continue;
                          const code = option.code.trim().toUpperCase();
                          if (codes.has(code)) {
                            showToast("Tarkib kodlari bir xil. Har kod uchun bitta mahsulot tanlang.", "danger");
                            return;
                          }
                          codes.add(code);
                          selected.push(option);
                        }
                        if (selected.length) addBundleItems(selected);
                        setBundlePickerOpen(false);
                      }}
                      onClose={() => setBundlePickerOpen(false)}
                      title="Setga mahsulot qo‘shish"
                    />
                  ) : null}
                  {!form.isCombo ? (
                    <p className="text-[13px] text-mz-text-muted">
                      Set belgisi olib tashlansa, saqlashda tarkib ham
                      o'chiriladi.
                    </p>
                  ) : null}
                  {form.isCombo && unlinkedBundleCount > 0 ? (
                    <p className="rounded-mz-control border border-mz-border bg-mz-surface px-3 py-2 text-sm text-mz-text">
                      Savatdagi narxni solishtirish uchun {unlinkedBundleCount} ta tarkibiy qatorni katalogdagi aniq mahsulot yoki variantga bog‘lang.
                      Hozircha bu set bo‘yicha tejamkorlik ko‘rsatilmaydi.
                    </p>
                  ) : null}
                  {errors.bundleItems ? (
                    <p
                      className="rounded-mz-control bg-mz-danger-bg px-3 py-2 text-[13px] font-medium text-mz-danger"
                      role="alert"
                    >
                      {errors.bundleItems}
                    </p>
                  ) : null}
                  {bundleItems.map((item, index) => {
                    const bundleProduct = item.componentProductId ? productOptionById.get(item.componentProductId) : undefined;
                    const allVariants = bundleProduct?.variants ?? [];
                    const availableVariants = allVariants.filter(variant => variant.isAvailable !== false);
                    const oldChoiceUnavailable = Boolean(item.componentVariantId && !availableVariants.some(variant => variant.id === item.componentVariantId));
                    return (
                    <div
                      className="grid min-w-0 gap-2 border-b border-mz-border pb-3 last:border-b-0 last:pb-0 md:grid-cols-2"
                      key={item.id ?? `bundle-${index}`}
                    >
                      <CatalogPickerField
                        categories={categories}
                        clearLabel="Qo‘lda kiritish"
                        disabled={isSaving}
                        items={productOptions}
                        label="Katalog mahsuloti"
                        onChange={id => {
                          const selected = productOptions.find(option => option.id === id);
                          updateBundleItem(index, {
                            componentProductId: selected?.id ?? null,
                            componentVariantId: selected?.id === item.componentProductId ? item.componentVariantId ?? null : null,
                            ...(selected ? {
                              componentCode: selected.code,
                              componentName: selected.name,
                            } : {}),
                          });
                        }}
                        value={item.componentProductId ?? ""}
                      />
                      {bundleProduct && (allVariants.length > 0 || oldChoiceUnavailable) ? (
                        <FormField label="Aniq variant">
                          {(props) => <Select {...props} value={item.componentVariantId ?? ""} disabled={isSaving}
                            onChange={event => {
                              const variant = availableVariants.find(row => row.id === event.target.value);
                              const defaultCode = item.componentCode === bundleProduct.code || allVariants.some(row => item.componentCode === bundleProduct.code + ":" + row.code);
                              updateBundleItem(index, {
                                componentVariantId: variant?.id ?? null,
                                ...(defaultCode ? { componentCode: variant?.code ? bundleProduct.code + ":" + variant.code : bundleProduct.code } : {}),
                              });
                            }}>
                            <option value="">{allVariants.length === 1 && allVariants[0]?.isDefault && allVariants[0]?.isAvailable !== false ? "Yagona asosiy variant" : "Tanlanmagan"}</option>
                            {oldChoiceUnavailable ? <option value={item.componentVariantId ?? ""} disabled>Avvalgi variant mavjud emas</option> : null}
                            {availableVariants.map(variant => <option key={variant.id} value={variant.id}>{variant.name}</option>)}
                          </Select>}
                        </FormField>
                      ) : null}
                      <FormField
                        label="Tarkib kodi"
                        required
                        {...(errors[`bundle-${index}-code`]
                          ? { error: errors[`bundle-${index}-code`] as string }
                          : {})}
                      >
                        {(props) => (
                          <TextInput
                            {...props}
                            required
                            value={item.componentCode}
                            onChange={(event) =>
                              updateBundleItem(index, {
                                componentCode: event.target.value,
                              })
                            }
                          />
                        )}
                      </FormField>
                      <FormField
                        label="Mahsulot nomi"
                        required
                        {...(errors[`bundle-${index}-name`]
                          ? { error: errors[`bundle-${index}-name`] as string }
                          : {})}
                      >
                        {(props) => (
                          <TextInput
                            {...props}
                            required
                            value={item.componentName}
                            onChange={(event) =>
                              updateBundleItem(index, {
                                componentName: event.target.value,
                              })
                            }
                          />
                        )}
                      </FormField>
                      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
                        <FormField
                          label="Miqdor"
                          required
                          {...(errors[`bundle-${index}-quantity`]
                            ? {
                                error: errors[
                                  `bundle-${index}-quantity`
                                ] as string,
                              }
                            : {})}
                        >
                          {(props) => (
                            <TextInput
                              {...props}
                              min={0.001}
                              required
                              step="0.001"
                              type="number"
                              value={item.quantity}
                              onChange={(event) =>
                                updateBundleItem(index, {
                                  quantity: event.target.value,
                                })
                              }
                            />
                          )}
                        </FormField>
                        <FormField label="Birlik">
                          {(props) => (
                            <TextInput
                              {...props}
                              maxLength={40}
                              value={item.unitLabel ?? ""}
                              onChange={(event) =>
                                updateBundleItem(index, {
                                  unitLabel: event.target.value,
                                })
                              }
                            />
                          )}
                        </FormField>
                        <Button
                          aria-label={`${item.componentName || "Tarkib qatori"}ni o'chirish`}
                          onClick={() =>
                            setBundleItems((current) =>
                              current.filter(
                                (_, candidate) => candidate !== index,
                              ),
                            )
                          }
                          size="sm"
                          type="button"
                          variant="danger"
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                    );
                  })}
                </CardBody>
              </Card>
            ) : null}

            <Card id="product-prices" className="scroll-mt-20">
              <CardHeader
                actions={
                  <Button onClick={addVariant} size="sm" variant="ghost">
                    Variant qo&apos;shish
                  </Button>
                }
                description="Bitta variant standart bo'lishi shart — u asosiy narx sifatida ishlatiladi"
                title="Narx va variantlar"
              />
              <CardBody className="grid gap-3">
                {isNew && variants.some((variant) => variant.sellingPrice.trim() && Number(variant.sellingPrice) === 0) ? (
                  <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
                    <input
                      checked={confirmFreePrice}
                      onChange={(event) => setConfirmFreePrice(event.target.checked)}
                      type="checkbox"
                    />
                    0 so‘m narxli variantlar bepul berilishini tasdiqlayman
                  </label>
                ) : null}
                {errors.variantDefault ? (
                  <p
                    className="rounded-mz-control bg-mz-danger-bg px-3 py-2 text-[13px] font-medium text-mz-danger"
                    role="alert"
                  >
                    {errors.variantDefault}
                  </p>
                ) : null}
                {variants.map((variant, index) => (
                  /*
                  1024-1279px da OVERFLOW bo'lardi: qat'iy `140px_140px_auto`
                  ustunlar + ikki tugma ~500px talab qilardi, lekin
                  `lg:grid-cols-[1fr_340px]` tashqi setkada asosiy ustun
                  ~338px edi. To'rt ustunli qator faqat `xl` dan boshlanadi;
                  pastda narx maydonlari ikkiga bo'linadi va tugmalar
                  alohida qatorga tushadi.
                */
                  <div
                    className="grid min-w-0 grid-cols-2 gap-2 rounded-mz-control border border-mz-border p-2 xl:grid-cols-[minmax(0,1fr)_minmax(5rem,9rem)_minmax(5rem,9rem)_auto] [&>:first-child]:col-span-2 xl:[&>:first-child]:col-span-1"
                    key={variant.id ?? `new-${index}`}
                  >
                    <FormField
                      label="Nomi"
                      {...(errors[`variant-${index}-name`]
                        ? { error: errors[`variant-${index}-name`] as string }
                        : {})}
                    >
                      {(props) => (
                        <TextInput
                          {...props}
                          placeholder="Katta / Kichik"
                          value={variant.name}
                          onChange={(event) =>
                            updateVariant(index, { name: event.target.value })
                          }
                        />
                      )}
                    </FormField>
                    <FormField
                      label="Narx"
                      required
                      {...(errors[`variant-${index}-price`]
                        ? { error: errors[`variant-${index}-price`] as string }
                        : {})}
                    >
                      {(props) => (
                        <TextInput
                          {...props}
                          min={0}
                          type="number"
                          value={variant.sellingPrice}
                          onChange={(event) =>
                            updateVariant(index, {
                              sellingPrice: event.target.value,
                            })
                          }
                        />
                      )}
                    </FormField>
                    <FormField
                      label="Tannarx"
                      {...(errors[`variant-${index}-cost`]
                        ? { error: errors[`variant-${index}-cost`] as string }
                        : {})}
                    >
                      {(props) => (
                        <TextInput
                          {...props}
                          min={0}
                          type="number"
                          value={variant.costPrice ?? ""}
                          onChange={(event) =>
                            updateVariant(index, {
                              costPrice: event.target.value,
                            })
                          }
                        />
                      )}
                    </FormField>
                    <div className="col-span-2 flex flex-wrap items-end gap-2 xl:col-span-1 xl:pb-0.5">
                      <Button
                        disabled={variant.isDefault}
                        onClick={() => makeDefault(index)}
                        size="sm"
                        variant={variant.isDefault ? "secondary" : "ghost"}
                      >
                        {variant.isDefault ? "Standart" : "Standart qil"}
                      </Button>
                      <Button
                        disabled={variants.length === 1}
                        onClick={() => {
                          /*
                          Saqlangan variantni olib tashlash MIJOZGA
                          ko'rinadigan o'zgarish (saqlashda u yopiladi),
                          shuning uchun tasdiqlanadi. Hali saqlanmagan
                          qatorni olib tashlash esa oddiy forma tahriri.
                        */
                          if (variant.id) {
                            setPendingVariantRemoval(index);
                            return;
                          }

                          removeVariant(index);
                        }}
                        size="sm"
                        variant="danger"
                      >
                        O&apos;chirish
                      </Button>
                    </div>
                  </div>
                ))}
              </CardBody>
            </Card>

            {/*
            QO'SHIMCHA BIRIKTIRISH.

            Ilgari bu tekis, 28px balandlikdagi `text-xs` chiplar ro'yxati
            edi: qidiruv yo'q, tanlanganlar aralash turardi va guruh
            sozlamalari (majburiy / min / maks) umuman ko'rinmasdi. Endi:
              - chip balandligi 40px, matn 13px;
              - qidiruv maydoni (katalog o'sganda kerak);
              - tanlanganlar tepada, alohida bo'limda, olib tashlash bilan;
              - har bir biriktirilgan modifier uchun majburiy, min va maks
                tanlov qoidalari shu yerning o'zida boshqariladi.
          */}
            <Card id="product-addons" className="scroll-mt-20">
              <CardHeader
                actions={
                  <ButtonLink href="/admin/modifiers" size="sm" variant="ghost">
                    Katalogni ochish
                  </ButtonLink>
                }
                description={`${selectedModifierIds.length} ta biriktirilgan`}
                title="Qo‘shimchalar"
              />
              <CardBody className="grid gap-3">
                {modifierCatalog.length === 0 ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <p className="text-sm text-mz-text-muted">
                      Qo‘shimchalar katalogi bo‘sh.
                    </p>
                    <ButtonLink
                      href="/admin/modifiers"
                      size="sm"
                      variant="ghost"
                    >
                      Qo&apos;shimcha yaratish
                    </ButtonLink>
                  </div>
                ) : (
                  <>
                    {selectedModifierIds.length > 0 ? (
                      <div className="grid gap-3">
                        <p className="text-[13px] font-semibold text-mz-text">
                          Biriktirilgan va tanlov qoidalari
                        </p>
                        {selectedModifierIds.map((modifierId) => {
                          const modifier = modifierCatalog.find(
                            (entry) => entry.id === modifierId,
                          );
                          const rule = modifierRules[modifierId] ?? {
                            isRequired: false,
                            minSelect: "0",
                            maxSelect: "",
                          };

                          if (!modifier) {
                            return null;
                          }

                          return (
                            <div
                              className="grid min-w-0 grid-cols-2 gap-2 rounded-mz-control border border-mz-border bg-mz-surface-sunken p-2 xl:grid-cols-[minmax(0,1fr)_minmax(5rem,8rem)_minmax(5rem,8rem)_auto]"
                              key={modifierId}
                            >
                              <div className="col-span-2 min-w-0 xl:col-span-1">
                                <div className="flex min-w-0 items-center gap-2">
                                  <AddonIcon src={modifier.imageUrl} />
                                  <p className="truncate text-sm font-semibold text-mz-text">
                                    {modifier.name}
                                  </p>
                                </div>
                                <p className="text-[13px] text-mz-text-muted">
                                  {Number(modifier.price) > 0
                                    ? formatMoney(modifier.price)
                                    : "Bepul"}
                                </p>
                                <Checkbox
                                  checked={rule.isRequired}
                                  label="Majburiy"
                                  onChange={(checked) =>
                                    updateModifierRule(modifierId, {
                                      isRequired: checked,
                                      ...(checked &&
                                      Number(rule.minSelect || 0) < 1
                                        ? { minSelect: "1" }
                                        : {}),
                                    })
                                  }
                                />
                              </div>
                              <FormField
                                label="Eng kam"
                                {...(errors[`modifier-${modifierId}-min`]
                                  ? {
                                      error:
                                        errors[`modifier-${modifierId}-min`],
                                    }
                                  : {})}
                              >
                                {(props) => (
                                  <TextInput
                                    {...props}
                                    max={20}
                                    min={0}
                                    onChange={(event) =>
                                      updateModifierRule(modifierId, {
                                        minSelect: event.target.value,
                                      })
                                    }
                                    type="number"
                                    value={rule.minSelect}
                                  />
                                )}
                              </FormField>
                              <FormField
                                hint="Bo'sh bo'lsa cheksiz"
                                label="Eng ko'p"
                                {...(errors[`modifier-${modifierId}-max`]
                                  ? {
                                      error:
                                        errors[`modifier-${modifierId}-max`],
                                    }
                                  : {})}
                              >
                                {(props) => (
                                  <TextInput
                                    {...props}
                                    max={20}
                                    min={1}
                                    onChange={(event) =>
                                      updateModifierRule(modifierId, {
                                        maxSelect: event.target.value,
                                      })
                                    }
                                    placeholder="Cheksiz"
                                    type="number"
                                    value={rule.maxSelect}
                                  />
                                )}
                              </FormField>
                              <button
                                aria-label={`${modifier.name} qo'shimchasini mahsulotdan ajratish`}
                                className="col-span-2 inline-flex min-h-11 items-center justify-center justify-self-start gap-1.5 self-start rounded-mz-control border border-mz-danger/30 px-3 text-[13px] font-semibold text-mz-danger transition hover:border-mz-danger hover:bg-mz-danger-bg xl:col-span-1 xl:self-center"
                                onClick={() => toggleModifier(modifierId)}
                                type="button"
                              >
                                <Icon className="h-4 w-4" name="close" />
                                Ajratish
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}

                    {modifierCatalog.length > 8 ? (
                      <SearchInput
                        aria-label="Katalogdan qo'shimcha qidirish"
                        placeholder="Qo'shimcha nomi"
                        value={modifierQuery}
                        onChange={(event) =>
                          setModifierQuery(event.target.value)
                        }
                      />
                    ) : null}

                    <div className="flex flex-wrap gap-2">
                      {visibleModifiers.map((modifier) => {
                        const isSelected = selectedModifierIds.includes(
                          modifier.id,
                        );

                        return (
                          <button
                            aria-pressed={isSelected}
                            className={`inline-flex min-h-10 items-center rounded-mz-pill border px-3.5 py-2 text-[13px] font-semibold transition ${
                              isSelected
                                ? "border-mz-accent bg-mz-info-bg text-mz-info"
                                : "border-mz-border-strong bg-mz-surface text-mz-text hover:border-mz-accent"
                            } ${modifier.isActive ? "" : "opacity-60"}`}
                            key={modifier.id}
                            onClick={() => toggleModifier(modifier.id)}
                            type="button"
                          >
                            <AddonIcon src={modifier.imageUrl} />
                            <span className="ml-1">
                              {modifier.name}
                              {Number(modifier.price) > 0
                                ? ` · ${formatMoney(modifier.price)}`
                                : ""}
                              {modifier.isActive ? "" : " (nofaol)"}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {visibleModifiers.length === 0 ? (
                      <p className="text-[13px] text-mz-text-muted">
                        Qidiruvga mos qo&apos;shimcha topilmadi.
                      </p>
                    ) : null}

                    <p className="text-[13px] text-mz-text-muted">
                      Eng ko&apos;p tanlov bo&apos;sh qolsa, yuqori chegara
                      qo&apos;yilmaydi.
                    </p>
                  </>
                )}
              </CardBody>
            </Card>
          </div>

          <aside className="grid min-w-0 content-start gap-3">
            <Card id="product-visibility" className="scroll-mt-20">
              <CardHeader title="Katalog holati" />
              <CardBody className="grid gap-3">
                <div className="flex flex-wrap gap-2">
                  {product ? (
                    <Badge
                      tone={
                        product.catalogVisibility === "CANONICAL"
                          ? "success"
                          : product.catalogVisibility === "CUSTOM"
                            ? "success"
                            : product.catalogVisibility === "LEGACY"
                              ? "warning"
                              : "neutral"
                      }
                    >
                      {catalogVisibilityLabel(product.catalogVisibility)}
                    </Badge>
                  ) : (
                    <Badge tone="neutral">YANGI</Badge>
                  )}
                  {product?.isCombo ? <Badge tone="info">SET</Badge> : null}
                </div>
                <p className="text-[13px] text-mz-text-muted">
                  Faol yangi mahsulotlar ommaviy katalog, POS va bot menyusida
                  ko'rinadi. Arxiv pozitsiyalar mijozlarga ko'rsatilmaydi.
                </p>
              </CardBody>
            </Card>

            {canEditBranchAvailability && effectiveId ? (
              <Card>
                <CardHeader
                  description="O'zgarish mijoz saytida darhol ko'rinadi"
                  title="Filial bo'yicha mavjudlik"
                />
                <CardBody className="grid gap-3">
                  {branches.map((branch) => {
                    const current = branchOverrides[branch.id] ??
                      product?.branchAvailabilities?.find(
                        (entry) => entry.branchId === branch.id,
                      )?.status ?? "AVAILABLE";

                    return (
                      <div className="grid gap-1.5" key={branch.id}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm text-mz-text">
                            {branch.name}
                          </span>
                          <Badge tone={availabilityTone(current)}>
                            {availabilityLabels[current]}
                          </Badge>
                        </div>
                        <Select
                          aria-label={`${branch.name} uchun mavjudlik`}
                          disabled={isSavingBranch}
                          value={current}
                          onChange={(event) =>
                            void setBranchAvailability(
                              branch.id,
                              event.target.value as AvailabilityStatus,
                            )
                          }
                        >
                          {Object.entries(availabilityLabels).map(
                            ([value, label]) => (
                              <option key={value} value={value}>
                                {label}
                              </option>
                            ),
                          )}
                        </Select>
                      </div>
                    );
                  })}
                </CardBody>
              </Card>
            ) : null}

            <Card>
              <CardHeader title="Rasm boshqaruvi" />
              <CardBody>
                <p className="text-[13px] text-mz-text-muted">
                  Rasm to&apos;g&apos;ridan-to&apos;g&apos;ri yuklanadi va media
                  serverida saqlanadi. Fayl nomi avtomatik beriladi, ya&apos;ni
                  bir xil nomli ikki rasm bir-birini almashtirmaydi.
                </p>
                <p className="mt-2 text-[13px] text-mz-text-muted">
                  Mavjud mahsulotlarning yo&apos;llari o&apos;zgarmadi —
                  quyidagi matn maydonini qo&apos;lda tahrirlash ham ishlaydi.
                </p>
              </CardBody>
            </Card>
          </aside>
        </div>
      </fieldset>

      {isDirty || isSaving ? (
        <div
          className={styles.controls}
          data-product-edit-controls
          data-scrolling={isScrolling ? "true" : "false"}
        >
          <span className="sr-only" aria-live="polite">
            {isDirty ? "Saqlanmagan o‘zgarishlar bor" : ""}
          </span>
          <Button disabled={isSaving || isUploadingImage} onClick={() => requestExit(editorHref)} variant="ghost">
            Bekor qilish
          </Button>
          <Button disabled={isUploadingImage || !isDirty} isLoading={isSaving} type="submit">
            {isSaving ? "Saqlanmoqda" : "Saqlash"}
          </Button>
        </div>
      ) : null}

      <Modal
        footer={<Button onClick={() => setIsImageOpen(false)} variant="ghost">Yopish</Button>}
        isOpen={isImageOpen && Boolean(imageSrc)}
        onClose={() => setIsImageOpen(false)}
        title="Mahsulot rasmi"
      >
        {imageSrc ? (
          <div className={styles.imagePreview}>
            <Image alt={form.name.trim() || "Mahsulot rasmi"} fill sizes="(max-width: 640px) 90vw, 32rem" src={imageSrc} unoptimized />
          </div>
        ) : null}
      </Modal>

      <Modal
        description="Variant saqlaganingizda yopiladi — buyurtma tarixi saqlanadi. Standart variant olib tashlansa, birinchi qolgan variant standart bo'ladi."
        footer={
          <>
            <Button
              onClick={() => setPendingVariantRemoval(null)}
              variant="ghost"
            >
              Bekor qilish
            </Button>
            <Button
              onClick={() => {
                if (pendingVariantRemoval !== null) {
                  removeVariant(pendingVariantRemoval);
                }

                setPendingVariantRemoval(null);
              }}
              variant="danger"
            >
              Olib tashlash
            </Button>
          </>
        }
        isOpen={pendingVariantRemoval !== null}
        onClose={() => setPendingVariantRemoval(null)}
        title={
          pendingVariantRemoval !== null
            ? `${variants[pendingVariantRemoval]?.name || "Variant"} olib tashlansinmi?`
            : "Variantni olib tashlash"
        }
      />

      <Modal
        description="Kiritilgan o'zgarishlar saqlanmaydi."
        footer={
          <>
            <Button onClick={() => setDiscardTarget(null)} variant="ghost">
              Tahrirlashda qolish
            </Button>
            <Button
              onClick={() => {
                const href = discardTarget;
                setDiscardTarget(null);
                if (href) router.push(href);
              }}
              variant="danger"
            >
              O&apos;zgarishlarni tashlab ketish
            </Button>
          </>
        }
        isOpen={discardTarget !== null}
        onClose={() => setDiscardTarget(null)}
        title="O'zgarishlarni bekor qilasizmi?"
      />
    </form>
  );
}
