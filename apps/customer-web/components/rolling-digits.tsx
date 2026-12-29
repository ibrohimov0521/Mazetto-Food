"use client";
import { useLayoutEffect, useRef } from "react";

/** Retain the right-aligned digits; only replaced digits enter the short rolling transition. */
export function RollingDigits({value}: {value:string}) {
  const previous=useRef(value);
  const prior=previous.current;
  useLayoutEffect(()=>{previous.current=value;},[value]);
  const digits=value.split("");
  return <span className="mz-rolling-digits"><span className="sr-only">{value}</span><span aria-hidden="true" className="mz-rolling-digits__visual">{digits.map((digit,index)=>{
    const place=digits.length-index;
    const old=prior[prior.length-place];
    return <span className="mz-rolling-digits__cell" key={place}><span className={digit!==old && /^\d$/.test(digit) && /^\d$/.test(old??"")?"mz-rolling-digits__changed":undefined} key={digit}>{digit}</span></span>;
  })}</span></span>;
}
