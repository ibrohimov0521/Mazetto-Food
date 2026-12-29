import test from "node:test";
import assert from "node:assert/strict";
import { normalizeMenuSearch, menuSearchIndex, matchesMenuSearch } from "@mazetto/ui/catalog-search";
test("shared catalog search matches case, Uzbek Cyrillic, Russian/Latin transliteration and ID", () => {
  const idx = menuSearchIndex({name:"Qo‘y go‘shtli Чизбургер",code:"QA-11",id:"fixture-42"});
  for (const term of ["QO'Y", "қўй", "cheese burger", "ЧИЗБУРГЕР", "#QA-11", "#fixture-42", "go'shtli chizburger"])
    assert.equal(matchesMenuSearch(idx,normalizeMenuSearch(term)),true,term);
  assert.equal(matchesMenuSearch(idx,normalizeMenuSearch("coffee")),false);
});
