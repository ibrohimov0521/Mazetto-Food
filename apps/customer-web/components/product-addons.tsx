import { HoldButton, QuantityDigits } from "@mazetto/ui/quantity-control";
import { useId } from "react";
import { useTranslations } from "next-intl";
import { AddonIcon } from "./addon-icon";
import styles from "./product-addons.module.css";

type Addon = {
  id: string;
  name: string;
  price: number | string;
  imageUrl?: string | null | undefined;
  min: number;
  max: number;
};

export function ProductAddons({
  addons,
  quantities,
  onChange,
  formatPrice,
}: {
  addons: Addon[];
  quantities: Record<string, number>;
  onChange: (id: string, quantity: number) => void;
  formatPrice: (price: Addon["price"]) => string;
}) {
  const titleId = useId();
  const t = useTranslations("Customer");
  if (!addons.length) return null;

  const groups = [
    { title: t("addonsByQuantity"), items: addons.filter((addon) => addon.max !== 1), toggle: false },
    { title: t("addonsBySelection"), items: addons.filter((addon) => addon.max === 1), toggle: true },
  ];

  return (
    <section aria-labelledby={titleId} className={styles.addons}>
      <h2 id={titleId} className={styles.title}>{t("qo_shimchalar_1fe8c7f3")}</h2>
      {groups.map(({ title, items, toggle }) => items.length > 0 && (
        <fieldset key={title} className={styles.group}>
          <legend>{title}</legend>
          <div className={styles.rows}>
            {items.map((addon) => {
              const selected = quantities[addon.id] ?? 0;
              const price = (Number(addon.price) > 0 ? "+" : "") + formatPrice(addon.price);
              const details = (
                <span className={styles.details}>
                  <AddonIcon src={addon.imageUrl} />
                  <span className={styles.copy}>
                    <span className={styles.name}>{addon.name}</span>
                    <small>
                      {toggle ? price : t("addonPricePerUnit", { price })}
                      {addon.min > 0 && " " + t("majburiy_bb39de69")}
                    </small>
                  </span>
                </span>
              );

              if (toggle) {
                return (
                  <label key={addon.id} className={styles.row} data-selected={selected > 0}>
                    {details}
                    <input
                      checked={selected > 0}
                      className={styles.checkbox}
                      disabled={addon.min > 0}
                      onChange={(event) => onChange(addon.id, event.currentTarget.checked ? 1 : 0)}
                      type="checkbox"
                    />
                  </label>
                );
              }

              return (
                <div key={addon.id} className={styles.row} data-selected={selected > 0}>
                  {details}
                  <div className={styles.stepper}>
                    <HoldButton
                      aria-label={t("decreaseAddon", { name: addon.name })}
                      className="mz-compact-control"
                      data-compact-control="step"
                      disabled={selected <= addon.min}
                      onStep={() => onChange(addon.id, selected - 1)}
                      type="button"
                    >
                      −
                    </HoldButton>
                    <output aria-label={addon.name}><QuantityDigits value={selected}/></output>
                    <HoldButton
                      aria-label={t("increaseAddon", { name: addon.name })}
                      className="mz-compact-control"
                      data-compact-control="step"
                      disabled={selected >= addon.max}
                      onStep={() => onChange(addon.id, selected + 1)}
                      type="button"
                    >
                      +
                    </HoldButton>
                  </div>
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
    </section>
  );
}
