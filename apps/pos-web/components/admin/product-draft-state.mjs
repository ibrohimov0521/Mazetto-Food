/**
 * Compare the values written to the API, not UI-only metadata or harmless
 * whitespace/number formatting. Keep row order where the API stores it.
 *
 * @param {{name:string,description:string,categoryId:string,miniCategoryId:string,image:string,preparationTime:string,isActive:boolean,isRecommended:boolean,sortOrder:string,isCombo:boolean,printerRouting:string}} form
 * @param {Array<{id?:string,name:string,sellingPrice:string,costPrice?:string|null,isDefault:boolean}>} variants
 * @param {string[]} modifierIds
 * @param {Record<string,{isRequired:boolean,minSelect:string,maxSelect:string}>} modifierRules
 * @param {Array<{id?:string,componentCode:string,componentName:string,componentProductId?:string|null,componentVariantId?:string|null,quantity:string,unitLabel?:string|null}>} bundleItems
 */
export function productDraftSnapshot(form, variants, modifierIds, modifierRules, bundleItems) {
  /** @param {string | null | undefined} value */
  function number(value) {
    if (value == null || value.trim() === "") return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : value;
  }

  return JSON.stringify([
    [
      form.name.trim(), form.description.trim(), form.categoryId, form.miniCategoryId,
      form.image.trim(), number(form.preparationTime) || null, form.isActive, form.isRecommended,
      number(form.sortOrder) ?? 0, form.isCombo, form.printerRouting,
    ],
    variants.map((variant) => [
      variant.id ?? null, variant.name.trim(), number(variant.sellingPrice),
      number(variant.costPrice), variant.isDefault,
    ]),
    modifierIds.map((id) => {
      const rule = modifierRules[id];
      return [id, rule?.isRequired ?? false, number(rule?.minSelect) ?? 0, number(rule?.maxSelect)];
    }),
    form.isCombo ? bundleItems.map((item) => [
      item.id ?? null, item.componentCode.trim(), item.componentName.trim(),
      item.componentProductId || null, item.componentVariantId || null, number(item.quantity), item.unitLabel?.trim() || null,
    ]) : [],
  ]);
}
