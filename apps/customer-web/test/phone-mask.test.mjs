import assert from "node:assert/strict";
import test from "node:test";
import { canonicalUzPhone, formatNationalPhone, readPhoneEdit, readPhonePaste, caretForOrdinal, digitOrdinal } from "@mazetto/ui/phone-mask";
test("full international, local and pasted punctuation normalize; reject excess/foreign/letters",()=>{
  for(const value of ["901234567","+998 (90) 123-45-67","00998901234567","998901234567"])assert.equal(canonicalUzPhone(value),"+998901234567");
  for(const value of ["+7901234567","foo901234567","9012345678","+998+901234567","123"])assert.equal(canonicalUzPhone(value),null);
  assert.equal(formatNationalPhone("901234567"),"(90) 123-45-67");
});
test("every digit ordinal maps to the same insertion point, including the end",()=>{
  for(let n=0;n<=9;n++){const display=formatNationalPhone("901234567".slice(0,n));for(let i=0;i<=n;i++)assert.equal(digitOrdinal(display,caretForOrdinal(display,i)),i);}
});
test("backspace/delete across separators and paste selection keep intended digits",()=>{
  assert.deepEqual(readPhoneEdit("901234567","(90) 12345-67",8,"deleteContentBackward"),{digits:"90124567",ordinal:4});
  assert.deepEqual(readPhoneEdit("901234567","(90) 12345-67",8,"deleteContentForward"),{digits:"90123567",ordinal:5});
  assert.deepEqual(readPhonePaste("901234567","(90) 123-45-67",0,14,"+998 99 654-32-10"),{digits:"996543210",ordinal:9});
  assert.deepEqual(readPhonePaste("901234567","(90) 123-45-67",5,8,"777"),{digits:"907774567",ordinal:5});
  assert.equal(readPhonePaste("901234567","(90) 123-45-67",14,14,"1"),null);
});
