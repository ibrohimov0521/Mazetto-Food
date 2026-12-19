import { useTranslations } from "next-intl";
import type { DeliveryLocation } from "@/lib/delivery-location";

export function CheckoutAddress({ location }: { location: DeliveryLocation }) {
  const t = useTranslations("Customer");
  const street = location.address.trim();
  const house = location.house.trim();
  // Some map results already include the house. Compare the final segment
  // only; other numbers can be part of the street or neighbourhood name.
  const ending = street.split(",").at(-1)?.trim().replace(/^(?:uy|дом|д\.)\s*/iu, "");
  const line = house && ending !== house
    ? [street, house].filter(Boolean).join(", ")
    : street;
  const note = [
    location.apartment && t("xonadon_8a4bbf1f") + " " + location.apartment,
    location.entrance && t("kirish_yo_lagi_79a62381") + " " + location.entrance,
    location.floor && t("qavat_1a1772dd") + " " + location.floor,
    location.landmark && t("mo_ljal_4700a7dc") + ": " + location.landmark,
  ].filter(Boolean).join(" · ");
  return (
    <div className="mf-address-copy">
      <strong className="break-words">{line}</strong>
      {note ? <p className="break-words">{note}</p> : null}
    </div>
  );
}
