"use client";
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type InputHTMLAttributes } from "react";

type Props=Omit<InputHTMLAttributes<HTMLInputElement>,"value"|"onChange"|"type"|"inputMode"|"maxLength"|"onPaste"> & {
  value:string;
  onValueChange:(value:string)=>void;
  length:4|5|6;
  busy?:boolean;
};
const clean=(text:string,length:number)=>text.replace(/[^0-9]/g,"").slice(0,length);
/** One real field: screen readers, Windows virtual keyboard, autofill, native
 * selection, deletion, and form submission continue to operate normally. */
export const CodeInput=forwardRef<HTMLInputElement,Props>(function CodeInput({
  value,onValueChange,length,busy=false,disabled,className="",autoComplete="one-time-code",onFocus,onBlur,...props
},outerRef){
  const input=useRef<HTMLInputElement>(null);
  const cells=useRef<HTMLDivElement>(null);
  const cursor=useRef<number|null>(null);
  const [focused,setFocused]=useState(false);
  const [selection,setSelection]=useState({start:0,end:0});
  const digits=clean(value,length);
  useImperativeHandle(outerRef,()=>input.current!,[]);
  const sync=()=>{
    const el=input.current;
    if(el)setSelection({start:el.selectionStart??digits.length,end:el.selectionEnd??digits.length});
  };
  useLayoutEffect(()=>{
    const el=input.current;
    if(el&&cursor.current!==null){
      el.setSelectionRange(cursor.current,cursor.current);cursor.current=null;
      sync();
    }
  });
  function commit(next:string,position:number){
    const el=input.current;
    const sanitized=clean(next,length);
    const caret=Math.min(position,sanitized.length);
    cursor.current=caret;
    if(el){el.value=sanitized;el.setSelectionRange(caret,caret);}
    setSelection({start:caret,end:caret});
    onValueChange(sanitized);
  }
  return <div className={"mz-code-input "+className} data-code-invalid={Boolean(props["aria-invalid"])||undefined} data-code-busy={busy||undefined} style={{"--mz-code-length":length} as CSSProperties}>
    <div className="mz-code-cells" aria-hidden="true" ref={cells}>
      {Array.from({length},(_,index)=>{
        const active=focused&&!disabled&&!busy&&(selection.end>selection.start?index>=selection.start&&index<selection.end:index===Math.min(selection.start,length-1));
        return <span className="mz-code-cell" data-code-active={active||undefined} data-code-filled={Boolean(digits[index])||undefined} key={index}>
          <span className="mz-code-digit" key={digits[index]??"empty"}>{digits[index]??""}</span>
        </span>;
      })}
    </div>
    <input {...props} ref={input} type="text" inputMode="numeric" autoComplete={autoComplete} autoCapitalize="off" spellCheck={false}
      className="mz-code-native" value={digits} maxLength={length} disabled={disabled} aria-busy={busy||undefined}
      onFocus={event=>{setFocused(true);sync();onFocus?.(event);}}
      onBlur={event=>{setFocused(false);onBlur?.(event);}}
      onSelect={sync}
      onKeyUp={sync}
      onClick={event=>{
        // The real input keeps native text selection. A normal pointer tap
        // chooses the corresponding visual cell, including the next empty cell.
        if(event.detail!==1||event.currentTarget.selectionStart!==event.currentTarget.selectionEnd)return;
        const nodes=cells.current?.children;if(!nodes)return;
        let position:number=length;
        for(let index=0;index<nodes.length;index++){
          const r=nodes[index]!.getBoundingClientRect();if(event.clientX<r.right){position=index;break;}
        }
        const next=Math.min(position,digits.length);
        event.currentTarget.setSelectionRange(next,next);sync();
      }}
      onChange={event=>{
        const raw=event.target.value;
        commit(raw,raw.slice(0,event.target.selectionStart??raw.length).replace(/[^0-9]/g,"").length);
      }}
      onPaste={event=>{
        event.preventDefault();
        const raw=clean(event.clipboardData.getData("text"),length);
        if(!raw)return;
        const start=event.currentTarget.selectionStart??digits.length;
        const end=event.currentTarget.selectionEnd??digits.length;
        if(raw.length===length){commit(raw,length);return;}
        commit(digits.slice(0,start)+raw+digits.slice(end),start+raw.length);
      }}
    />
  </div>;
});
