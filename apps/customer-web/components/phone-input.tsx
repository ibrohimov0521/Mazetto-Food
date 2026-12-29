"use client";
import { useLocale, useTranslations } from "next-intl";
import { MaskedPhoneInput } from "@mazetto/ui/phone-input";
export { nationalPhoneValue } from "@mazetto/ui/phone-mask";

export function PhoneInput({value,onChange,disabled=false,id,invalid=false,describedBy}:{
  value:string;onChange:(value:string)=>void;disabled?:boolean;id?:string;invalid?:boolean;describedBy?:string;
}){
  const t=useTranslations("Customer");
  const ru=useLocale()==="ru";
  return <label className="grid min-w-0 gap-2 text-sm font-semibold text-[color:var(--mf-text)]">
    {t("telefon_raqam_bf9c4c5d")}
    <MaskedPhoneInput value={value} onValueChange={onChange} disabled={disabled} id={id}
      aria-label={t("telefon_raqam_bf9c4c5d")} aria-invalid={invalid||undefined} aria-describedby={describedBy}
      invalidMessage={ru?"Введите 9 цифр номера Узбекистана.":"O‘zbekiston telefon raqami 9 xonali bo‘lishi kerak."}
      rejectedMessage={ru?"Введённое значение не принято. Введите 9 цифр после +998.":"Kiritilgan qiymat qabul qilinmadi. +998 bilan 9 raqam kiriting."}
      digitsHint={ru?"9 цифр":"9 raqam"}
      completeMessage={ru?"Формат номера верный (не подтверждён).":"Raqam formati to‘g‘ri (tasdiqlanmagan)."} />
  </label>;
}
