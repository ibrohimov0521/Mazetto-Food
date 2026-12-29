"use client";
import { MaskedPhoneInput } from "@mazetto/ui/phone-input";
export { nationalPhoneValue } from "@mazetto/ui/phone-mask";
export function PhoneInput({value,onChange,disabled=false,name,autoComplete="tel-national"}:{
  value:string;onChange:(value:string)=>void;disabled?:boolean;name?:string;autoComplete?:string;
}){
  return <label className="grid min-w-0 gap-2 text-sm font-semibold text-mz-text">Telefon raqam
    <MaskedPhoneInput value={value} onValueChange={onChange} disabled={disabled} name={name} autoComplete={autoComplete} aria-label="Telefon raqam" required />
  </label>;
}
