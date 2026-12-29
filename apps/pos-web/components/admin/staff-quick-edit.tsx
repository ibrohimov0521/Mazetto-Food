"use client";
import { useRef,useState } from "react";
import { apiFetch,SessionExpiredError } from "../../lib/api";
import { Button } from "../admin-ui/button";
import { Modal } from "../admin-ui/modal";
type StaffName = {id:string; name:string; updatedAt:string};
type Row = StaffName & {draft:string; result?:string; saved?:boolean};
export function StaffQuickEdit({staff,onClose,onSaved}:{staff:StaffName[];onClose:()=>void;onSaved:(ids:string[])=>void}){
 const [rows,setRows]=useState<Row[]>(()=>staff.map(row=>({...row,draft:row.name})));
 const [step,setStep]=useState<"edit"|"preview"|"result">("edit");
 const [busy,setBusy]=useState(false),[discard,setDiscard]=useState(false);
 const lock=useRef(false);
 const changed=rows.filter(row=>!row.saved&&row.draft.trim()!==row.name);
 const invalid=changed.some(row=>!row.draft.trim()||row.draft.trim().length>120||!Number.isFinite(Date.parse(row.updatedAt)));
 function close(){if(lock.current)return;if(changed.length&&step!=="result")setDiscard(true);else onClose();}
 async function save(){
  if(lock.current||invalid||!changed.length)return;
  lock.current=true;setBusy(true);const completed:string[]=[];
  try{for(const row of changed){
    try{await apiFetch("/staff/"+encodeURIComponent(row.id),{method:"PATCH",body:JSON.stringify({name:row.draft.trim(),expectedUpdatedAt:row.updatedAt})});completed.push(row.id);setRows(current=>current.map(item=>item.id===row.id?{...item,saved:true,result:"Saqlandi"}:item));}
    catch(e){setRows(current=>current.map(item=>item.id===row.id?{...item,result:e instanceof Error?e.message:"Saqlab bo‘lmadi"}:item));if(e instanceof SessionExpiredError)break;}
  }}finally{lock.current=false;setBusy(false);setStep("result");if(completed.length)onSaved(completed);}
 }
 return <Modal isOpen title="Tanlangan xodimlar ismini tahrirlash" description="Faqat ism o‘zgaradi. Login, rol, filial, faol smena va moliyaviy holatlar o‘zgartirilmaydi." onClose={close} dismissOnBackdrop={false}
 footer={discard?<><Button variant="ghost" onClick={()=>setDiscard(false)}>Davom etish</Button><Button variant="danger" onClick={onClose}>O‘zgarishlarni bekor qilish</Button></>:step==="edit"?<><Button variant="ghost" onClick={close}>Bekor qilish</Button><Button disabled={!changed.length||invalid} onClick={()=>setStep("preview")}>O‘zgarishlarni ko‘rish</Button></>:step==="preview"?<><Button variant="ghost" disabled={busy} onClick={()=>setStep("edit")}>Orqaga</Button><Button isLoading={busy} onClick={()=>void save()}>Tasdiqlash va saqlash</Button></>:<Button onClick={onClose}>Yopish</Button>}>
 <div className="grid gap-2">
  <p role="status" className="text-sm">{rows.length} ta tanlandi · {changed.length} ta o‘zgarish{step==="result"?" · "+rows.filter(row=>row.saved).length+" saqlandi":""}</p>
  {discard?<p role="alert">Saqlanmagan o‘zgarishlar yo‘qoladi.</p>:null}
  {invalid?<p role="alert">Ism yoki xodim versiyasini tekshiring.</p>:null}
  {step==="edit"?rows.map(row=><label key={row.id} className="grid gap-1 rounded-mz-control border border-mz-border p-3 text-sm">{row.name || "Ism kiritilmagan"}{row.draft.trim()!==row.name?" · O‘zgartirildi":""}<input className="min-h-11 w-full rounded-mz-control border border-mz-border bg-mz-surface px-2 text-mz-text" maxLength={120} value={row.draft} onChange={event=>setRows(current=>current.map(item=>item.id===row.id?{...item,draft:event.target.value}:item))}/></label>):step==="preview"?changed.map(row=><p key={row.id} className="break-words rounded-mz-control border border-mz-border p-3 text-sm">{row.name} → {row.draft.trim()}</p>):rows.filter(row=>row.result||row.draft.trim()!==row.name).map(row=><p key={row.id} className="break-words rounded-mz-control border border-mz-border p-3 text-sm">{row.name}: {row.result??"Yuborilmadi"}</p>)}
 </div></Modal>;
}
