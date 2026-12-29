// A preview is only computed from confirmed, exactly representable line
// totals. The caller must replace it with the server response, including a
// rejected/stale mutation. No guessed item identifiers or prices.
function minor(value){
  if(typeof value!=="string"||!/^\d+(?:\.\d{1,2})?$/.test(value))return null;
  const [whole,fraction=""]=value.split(".");
  const result=Number(whole)*100+Number(fraction.padEnd(2,"0"));
  return Number.isSafeInteger(result)?result:null;
}
function money(value){return (value/100).toFixed(2).replace(/\.00$/,"");}
export function optimisticCartChange(cart,id,operation){
  const item=cart.items.find(row=>row.id===id);
  if(!item||!Number.isSafeInteger(item.quantity)||item.quantity<1)return null;
  const count=operation==="remove"?0:item.quantity+(operation==="inc"?1:-1);
  if(count<0||count>99)return null;
  const total=minor(cart.total),oldLine=minor(item.lineTotal);
  if(total===null||oldLine===null||oldLine%item.quantity!==0)return null;
  const line=oldLine/item.quantity*count, nextTotal=total-oldLine+line;
  if(!Number.isSafeInteger(line)||!Number.isSafeInteger(nextTotal)||nextTotal<0)return null;
  return {...cart,total:money(nextTotal),items:cart.items.flatMap(row=>row.id!==id?[row]:count?[{...row,quantity:count,lineTotal:money(line)}]:[])};
}
