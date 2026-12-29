"use client";
import { useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { canonicalUzPhone, caretForOrdinal, formatNationalPhone, nationalPhoneValue, readPhoneEdit, readPhonePaste } from "./phone-mask.mjs";

type Base=Omit<InputHTMLAttributes<HTMLInputElement>,"value"|"onChange"|"type"|"inputMode"|"onPaste">;
type Props=Base & {
  value:string;
  onValueChange:(value:string)=>void;
  /** Generic contact numbers can retain the existing international/free-text business contract. */
  mode?:"national"|"contact";
  frameClassName?:string;
  prefixClassName?:string;
  invalidMessage?:string;
  completeMessage?:string;
  rejectedMessage?:string;
  digitsHint?:string;
};
export function MaskedPhoneInput({value,onValueChange,mode="national",frameClassName="",prefixClassName="",invalidMessage="Telefon raqami 9 xonali bo‘lishi kerak.",completeMessage="Raqam formati to‘g‘ri (tasdiqlanmagan).",rejectedMessage="Kiritilgan qiymat qabul qilinmadi. +998 bilan 9 raqam kiriting.",digitsHint="9 raqam",className="",id,required,disabled,onBlur,autoComplete,...props}:Props){
  const internalId=useId();
  const fieldId=id??internalId, hintId=fieldId+"-phone-hint";
  const input=useRef<HTMLInputElement>(null);
  const caret=useRef<number|null>(null);
  const [touched,setTouched]=useState(false);
  const [rejected,setRejected]=useState(false);
  const [prefixDraft,setPrefixDraft]=useState<string|null>(null);
  const digits=nationalPhoneValue(value);
  const contact=mode==="contact";
  const display=contact?value:prefixDraft??formatNationalPhone(digits);
  const valid=canonicalUzPhone(value)!==null;
  const invalid=Boolean(props["aria-invalid"])||(!contact && (rejected || (touched && (digits.length>0 || required) && !valid)));
  useLayoutEffect(()=>{
    if(caret.current!==null&&input.current&&document.activeElement===input.current){
      input.current.setSelectionRange(caret.current,caret.current);caret.current=null;
    }
  });
  function commit(edit:{digits:string;ordinal:number}|null,replaceInvalid=false){
    const el=input.current;
    if(!edit){
      setRejected(true);setPrefixDraft(null);
      if(replaceInvalid){onValueChange("");if(el){el.value="";el.setSelectionRange(0,0);}return;}
      if(el){const old=el.selectionStart??display.length;el.value=display;el.setSelectionRange(Math.min(old,display.length),Math.min(old,display.length));}
      return;
    }
    setRejected(false);setPrefixDraft(null);
    const formatted=formatNationalPhone(edit.digits);
    const position=caretForOrdinal(formatted,edit.ordinal);
    caret.current=position;
    if(el){el.value=formatted;el.setSelectionRange(position,position);}
    onValueChange(edit.digits);
  }
  const described=[props["aria-describedby"],!contact?hintId:null].filter(Boolean).join(" ")||undefined;
  return <span className="mz-phone-field">
    <span className={"mz-phone-frame "+frameClassName} data-phone-invalid={invalid||undefined} data-phone-valid={valid&&!invalid||undefined}>
      {!contact&&prefixDraft===null&&<span className={"mz-phone-prefix "+prefixClassName} aria-hidden="true">+998</span>}
      <input {...props} ref={input} id={fieldId} className={"mz-phone-input "+className} type="tel" inputMode="tel" autoComplete={autoComplete??(contact?"tel":"tel-national")} disabled={disabled} required={required}
        maxLength={contact?(props.maxLength??40):24}
        value={display} aria-label={props["aria-label"]} aria-describedby={described} aria-invalid={invalid||undefined}
        placeholder={props.placeholder??(contact?"+998 90 123 45 67":"(90) 123-45-67")}
        onChange={event=>{
          if(contact){onValueChange(event.target.value);return;}
          const raw=event.target.value;
          // Accept users typing the full international prefix, as well as
          // pasting it. Once +998 is complete the fixed prefix resumes.
          if(/^\+(?:9{0,2})$/.test(raw)){
            setPrefixDraft(raw);setRejected(false);onValueChange("");return;
          }
          const edit=readPhoneEdit(digits,raw,event.target.selectionStart??raw.length,(event.nativeEvent as InputEvent).inputType);
          commit(edit,!edit&&(prefixDraft!==null||raw.startsWith("+")||/^\d+$/.test(raw)));

        }}
        onPaste={event=>{
          if(contact)return;
          event.preventDefault();const el=event.currentTarget;
          const raw=event.clipboardData.getData("text");
          const start=el.selectionStart??display.length, end=el.selectionEnd??display.length;
          const edit=readPhonePaste(digits,display,start,end,raw);
          commit(edit,!edit&&(raw.trim().startsWith("+")||start===0&&end===display.length));

        }}
        onBlur={event=>{
          setTouched(true);
          if(prefixDraft!==null){setPrefixDraft(null);setRejected(true);}
          if(contact){const normalized=canonicalUzPhone(value);if(normalized&&normalized!==value)onValueChange(normalized);}
          onBlur?.(event);
        }}
      />
      {valid&&!invalid&&<span className="mz-phone-valid-icon" role="img" aria-label={completeMessage}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="m5 12 4 4L19 6" strokeLinecap="round" strokeLinejoin="round"/></svg></span>}
    </span>
    {!contact&&<span className={invalid?"mz-phone-error":"mz-phone-hint"} id={hintId} role={invalid?"status":undefined}>{invalid?(rejected?rejectedMessage:invalidMessage):"+998 · "+(valid?completeMessage:digitsHint)}</span>}
  </span>;
}
