/** Convert supported Uzbek inputs to national digits without silently truncating a number. */
export function parseNationalPhone(raw) {
  const text=String(raw??"").trim();
  if(!/^[+\d\s().-]*$/u.test(text)) return null;
  let digits=text.replace(/\D/g,"");
  const international=/^(?:\+|00)/.test(text);
  if (text.includes("+") && (!text.startsWith("+") || text.slice(1).includes("+"))) return null;
  if(international){
    const prefix=text.startsWith("+")?"998":"00998";
    if(!digits.startsWith(prefix))return null;
    digits=digits.slice(prefix.length);
  }else if(digits.length>9 && digits.startsWith("998"))digits=digits.slice(3);
  return digits.length<=9?digits:null;
}
export function nationalPhoneValue(raw,previous=""){
  return parseNationalPhone(raw)??previous;
}
export function canonicalUzPhone(raw){
  const digits=parseNationalPhone(raw);
  return digits?.length===9?"+998"+digits:null;
}
export function formatNationalPhone(digits){
  if(!digits)return "";
  const a=digits.slice(0,2);
  return "("+a+(a.length===2?")":"")+(digits.length>2?" "+digits.slice(2,5):"")+(digits.length>5?"-"+digits.slice(5,7):"")+(digits.length>7?"-"+digits.slice(7,9):"");
}
export function digitOrdinal(display,caret){return display.slice(0,Math.max(0,caret)).replace(/\D/g,"").length;}
export function caretForOrdinal(display,ordinal){
  const total=digitOrdinal(display,display.length);
  if(ordinal>=total)return display.length;
  if(ordinal<=0)return display.search(/\d/)<0?0:display.search(/\d/);
  let n=0;for(let i=0;i<display.length;i++){if(/\d/.test(display[i])&&++n===ordinal)return i+1;}
  return display.length;
}
/** Interpret native edit after the browser changes a formatted input; separator deletes remove an adjacent digit. */
export function readPhoneEdit(previous,raw,caret,inputType=""){
  const parsed=parseNationalPhone(raw);
  if(parsed===null)return null;
  let digits=parsed;
  let ordinal=digitOrdinal(raw,caret);
  if(/^(?:\+|00)/.test(raw.trim())||raw.replace(/\D/g,"").length>9)ordinal=digits.length;
  if(digits===previous && raw!==formatNationalPhone(previous)){
    if(inputType==="deleteContentBackward" && ordinal>0){
      digits=previous.slice(0,ordinal-1)+previous.slice(ordinal);ordinal--;
    }else if(inputType==="deleteContentForward" && ordinal<previous.length){
      digits=previous.slice(0,ordinal)+previous.slice(ordinal+1);
    }
  }
  return {digits,ordinal:Math.min(ordinal,digits.length)};
}
export function readPhonePaste(previous,display,start,end,raw){
  const pasted=parseNationalPhone(raw);
  if(pasted===null)return null;
  if(/^(?:\+|00)/.test(raw.trim())||raw.replace(/\D/g,"").length>9||pasted.length===9)return {digits:pasted,ordinal:pasted.length};
  const from=digitOrdinal(display,start),to=digitOrdinal(display,end);
  const digits=previous.slice(0,from)+pasted+previous.slice(to);
  return digits.length<=9?{digits,ordinal:from+pasted.length}:null;
}
