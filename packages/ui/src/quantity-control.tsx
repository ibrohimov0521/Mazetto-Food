"use client";
import { useEffect, useLayoutEffect, useRef, type ButtonHTMLAttributes, type PointerEvent, type MouseEvent } from "react";

type StepResult=void|boolean|Promise<void|boolean>;
type HoldProps=Omit<ButtonHTMLAttributes<HTMLButtonElement>,"onClick"|"onPointerDown"|"onPointerUp"|"onPointerCancel"|"onPointerLeave"> & {
  onStep:(button:HTMLButtonElement)=>StepResult;
  hold?:boolean;
  pending?:boolean;
};
/** Normal clicks remain native; held pointers repeat after 400ms, one
 * operation at a time. Leaving, cancellation, blur or unmount stops repeats. */
export function HoldButton({onStep,hold=true,pending=false,disabled=false,children,...props}:HoldProps){
  const latest=useRef({onStep,hold,pending,disabled});
  latest.current={onStep,hold,pending,disabled};
  const element=useRef<HTMLButtonElement>(null);
  const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const pointer=useRef<number|null>(null);
  const repeated=useRef(false);
  const executing=useRef(false);
  const generation=useRef(0);
  const cleanup=useRef<(()=>void)|null>(null);
  function stop(){
    pointer.current=null;generation.current++;
    cleanup.current?.();cleanup.current=null;
    if(timer.current!==null){clearTimeout(timer.current);timer.current=null;}
  }
  async function execute(button:HTMLButtonElement){
    if(latest.current.disabled||latest.current.pending||executing.current)return false;
    executing.current=true;
    try{const result=latest.current.onStep(button);return (result instanceof Promise ? await result : result)!==false;}
    catch{return false;}
    finally{executing.current=false;}
  }
  async function repeat(epoch:number){
    if(pointer.current===null||epoch!==generation.current||latest.current.disabled||!latest.current.hold||!element.current?.isConnected){stop();return;}
    if(latest.current.pending||executing.current){
      timer.current=setTimeout(()=>void repeat(epoch),140);return;
    }
    repeated.current=true;
    const keep=await execute(element.current);
    if(epoch!==generation.current||pointer.current===null)return;
    if(!keep){stop();return;}
    timer.current=setTimeout(()=>void repeat(epoch),140);
  }
  function start(event:PointerEvent<HTMLButtonElement>){
    if(!event.isPrimary||event.button!==0)return;
    stop();repeated.current=false;
    if(latest.current.disabled||latest.current.pending||!hold)return;
    pointer.current=event.pointerId;
    function finish(ev:globalThis.PointerEvent){if(pointer.current===ev.pointerId)stop();}
    function visibility(){if(document.hidden)stop();}
    window.addEventListener("pointerup",finish);window.addEventListener("pointercancel",finish);window.addEventListener("blur",stop);document.addEventListener("visibilitychange",visibility);
    cleanup.current=()=>{window.removeEventListener("pointerup",finish);window.removeEventListener("pointercancel",finish);window.removeEventListener("blur",stop);document.removeEventListener("visibilitychange",visibility);};

    const epoch=generation.current;
    timer.current=setTimeout(()=>void repeat(epoch),400);
  }
  function click(event:MouseEvent<HTMLButtonElement>){
    if(event.detail>0&&repeated.current){repeated.current=false;event.preventDefault();return;}
    if(latest.current.pending||executing.current){event.preventDefault();return;}
    void execute(event.currentTarget);
  }
  useEffect(()=>()=>stop(),[]);
  useEffect(()=>{if(disabled||!hold)stop();},[disabled,hold]);
  return <button {...props} ref={element} disabled={disabled} aria-disabled={pending||props["aria-disabled"]||undefined}
    onPointerDown={start} onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop}
    onPointerLeave={event=>{if(event.pointerType==="mouse")stop();}}
    onClick={click} data-mz-hold={hold?"true":undefined}>{children}</button>;
}

/** Only altered digits animate; the actual accessible value is never duplicated. */
export function QuantityDigits({value}:{value:number|string}){
  const text=String(value);
  const previous=useRef(text);
  const before=previous.current;
  useLayoutEffect(()=>{previous.current=text;},[text]);
  return <span className="mz-quantity-digits">{text.split("").map((digit,i)=>{
    const place=text.length-i,old=before[before.length-place];
    return <span className="mz-quantity-digit-cell" key={place}><span data-mz-digit-change={digit!==old&&/^\d$/.test(digit)&&/^\d$/.test(old??"")||undefined} key={digit}>{digit}</span></span>;
  })}</span>;
}
