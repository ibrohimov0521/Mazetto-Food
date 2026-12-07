import { CustomerMenuSections } from "@/components/customer-menu-sections";
import { ContactFooter } from "@/components/contact-footer";
import { SiteShell } from "@/components/site-shell";
import { getPublicMenu } from "@/lib/public-catalog";
import { pageMetadata } from "@/lib/seo";
import { readMenuLocation } from "@/lib/menu-discovery.mjs";

export const revalidate = 300;
export async function generateMetadata({ params }: { params: Promise<{ locale: "uz" | "ru" }> }) {
  const { locale } = await params;
  const isRussian = locale === "ru";
  return pageMetadata(
    isRussian ? "Меню — лаваш, бургеры и наборы" : "Menyu - lavash, burger va setlar",
    isRussian
      ? "Меню и цены Mazetto Food. Выбирайте лаваш, бургеры, хот-доги, наборы и напитки, оформляйте заказ онлайн."
      : "Mazetto Food menyusi va narxlari. Lavash, burger, hot-dog, setlar va ichimliklarni tanlang va onlayn buyurtma qiling.",
    (isRussian ? "/ru" : "") + "/menu",
    undefined,
    locale,
  );
}
export default async function MenuPage({
  searchParams,
}: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [initial, values] = await Promise.all([
    getPublicMenu().catch(() => undefined),
    searchParams,
  ]);
  const params = new URLSearchParams();
  for (const key of ["category", "product", "mini", "q"]) {
    const raw = values[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (value) params.set(key, value);
  }
  const location = readMenuLocation(params);
  return (
    <SiteShell>
      <CustomerMenuSections initialLocation={location} {...(initial ? { initial } : {})} />
      <div className="mf-page-gutter pb-4">
        <ContactFooter showProfile />
      </div>
    </SiteShell>
  );
}
