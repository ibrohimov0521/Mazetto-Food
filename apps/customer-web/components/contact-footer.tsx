"use client";
import { useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { MapPin, Phone, UserRound, ReceiptText } from "lucide-react";
import { useCart } from "../lib/cart";
import styles from "./contact-footer.module.css";
import {
  branchMapLinks,
  isSupportPhoneValid,
  supportLinks,
  supportPhone,
} from "../lib/contact";

export function ContactFooter({ showProfile = false }: { showProfile?: boolean }) {
  const t = useTranslations("Customer");
  const { customer } = useCart();
  return (
    <footer className={styles.footer} role="contentinfo" aria-label={t("mazetto_food_aloqa_71b8bdad")}>
      <div className={styles.row}>
        <div className={styles.contacts}>
          <p className={styles.heading}>{t("biz_bilan_bog_laning_d72e6366")}</p>
          <div className={styles.primaryActions}>
            {isSupportPhoneValid ? (
              <a className={styles.link} data-contact-phone href={"tel:" + supportPhone.href}>
                <Phone aria-hidden="true" size={17} />
                <span>{t("contactCall")}<span className={styles.phoneNumber}>{supportPhone.display}</span></span>
              </a>
            ) : (
              <span className={styles.link} data-contact-phone>
                <Phone aria-hidden="true" size={17} /><span>{supportPhone.display}</span>
              </span>
            )}
            <details className={styles.location}>
              <summary className={styles.link}>
                <MapPin aria-hidden="true" size={17} /><span>{t("contactLocation")}</span>
              </summary>
              <ul aria-label={t("contactMapChooser")} className={styles.providers}>
                <li><a href={branchMapLinks.yandex} target="_blank" rel="noopener noreferrer">{t("yandex_xarita_ae7e848a")}</a></li>
                <li><a href={branchMapLinks.google} target="_blank" rel="noopener noreferrer">{t("google_xarita_6ccca36b")}</a></li>
              </ul>
            </details>
          </div>
          <ul aria-label={t("contactSocial")} className={styles.social}>
            <li><a href={supportLinks.instagram} target="_blank" rel="noopener noreferrer">{t("instagram_5721bbef")}</a></li>
            <li><a href={supportLinks.telegram} target="_blank" rel="noopener noreferrer">{t("telegram_edbea9ff")}</a></li>
          </ul>
        </div>
        {showProfile ? (
          <div className={styles.profile}>
            <UserRound className={styles.userIcon} aria-hidden="true" size={20} />
            <div className={styles.identity}>
              <p className={styles.heading}>{customer?.accessToken ? t("profil_ulangan_817fff34") : t("mening_profilim_d0a7ca97")}</p>
              {customer?.accessToken ? <p className={styles.details}>{customer.name}<span>{customer.phone}</span></p> : null}
            </div>
            <Link className={styles.link} href={customer?.accessToken ? "/orders" : "/profile"}>
              <ReceiptText aria-hidden="true" size={17} />
              <span>{customer?.accessToken ? t("buyurtmalarim_44dff903") : t("kirish_623383aa")}</span>
            </Link>
          </div>
        ) : null}
      </div>
      <div className={styles.creditRow}>
        <a className={styles.credit} href="https://t.me/BESTteamuzbot" target="_blank" rel="noopener noreferrer" aria-label={t("created_by_bt_telegram_bot_d674193c")}>
          <img src="/brand/bt-mark-v1.webp" alt={t("bt_95355e8d")} width={24} height={24} loading="lazy" decoding="async" />
          <span>{t("created_by_bt_634058fd")}</span>
        </a>
      </div>
    </footer>
  );
}
