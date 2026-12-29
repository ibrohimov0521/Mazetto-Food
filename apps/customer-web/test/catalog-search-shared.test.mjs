import test from "node:test";
import assert from "node:assert/strict";
import { normalizeMenuSearch, menuSearchIndex, matchesMenuSearch } from "@mazetto/ui/catalog-search";
test("shared catalog search matches case, Uzbek Cyrillic, Russian/Latin transliteration and ID", () => {
  const idx = menuSearchIndex({name:"Qo‘y go‘shtli Чизбургер",code:"QA-11",id:"fixture-42"});
  for (const term of ["QO'Y", "қўй", "cheese burger", "ЧИЗБУРГЕР", "#QA-11", "#fixture-42", "go'shtli chizburger"])
    assert.equal(matchesMenuSearch(idx,normalizeMenuSearch(term)),true,term);
  assert.equal(matchesMenuSearch(idx,normalizeMenuSearch("coffee")),false);
});

test("numeric token in a multi-word query does not select another numbered product",()=>{
 const query=normalizeMenuSearch("Sinov Lavash 3");
 assert.equal(matchesMenuSearch(menuSearchIndex({name:"Sinov Lavash 3",id:"demo-2"}),query),true);
 assert.equal(matchesMenuSearch(menuSearchIndex({name:"Sinov Lavash 4",id:"demo-3"}),query),false);
 assert.equal(matchesMenuSearch(menuSearchIndex({name:"Sinov Lavash 13",id:"demo-12"}),query),false);
 assert.equal(matchesMenuSearch(menuSearchIndex({name:"Sinov Lavash 23",id:"demo-22"}),query),false);
 assert.equal(matchesMenuSearch(menuSearchIndex({name:"Sinov Lavash 23",id:"demo-22"}),normalizeMenuSearch("23")),true);
});
