import assert from "node:assert/strict";
import test from "node:test";
import { conciseProductDetail, relatedProductChoices, splitDrinkTitleVolume } from "../lib/product-discovery.mjs";

test("starts the card with actual specific text, keeping descriptions untouched", () => {
  const full = "Mazetto Lavash. Achchiq qalampir va go‘sht bilan pishirilgan, katta lavash.";
  const summary = conciseProductDetail("Mazetto Lavash", full);
  assert.match(summary, /^Achchiq qalampir/);
  assert(summary.length <= 44);
  assert.equal(full, "Mazetto Lavash. Achchiq qalampir va go‘sht bilan pishirilgan, katta lavash.");
  assert.equal(conciseProductDetail("Lavash", "Lavash.", [{name:"Standart"}]), "");
  assert.equal(conciseProductDetail("Suv", null, [{name:"500 ml"}]), "500 ml");
  assert.equal(conciseProductDetail("Сок", null, [{name:"Стандартный вариант"}]), "");
  assert.equal(conciseProductDetail("Suv", null, [{name:"500 ml"}, {name:"1 litr"}]), "");
});

test("catalog copy keeps complete source clauses and never splits a single long word", () => {
  assert.equal(conciseProductDetail("Lavash","Lavash. Tovuqli va pishloqli. Qolgan tafsilotlar mahsulot sahifasida."),"Tovuqli va pishloqli.");
  const word="КлассическийОченьДлинныйНеРазбиваемыйНазвание";
  assert.ok(conciseProductDetail("Fixture",word+" extra text").startsWith(word));
  assert.equal(conciseProductDetail("Fixture","Kalit JudaUzunKeyingiSozQirqilmasligiKerakliginiTekshiradi."),"Kalit…");
});

test("related items use only the same category, favor the same mini-category and are capped", () => {
  const viewed = { id: "a", categoryId: "food", miniCategoryId: "lavash" };
  const other = { id: "drink", categoryId: "drink" };
  const first = { id: "b", categoryId: "food" };
  const best = { id: "c", categoryId: "food", miniCategoryId: "lavash" };
  const featured = { id: "d", categoryId: "food", isRecommended: true };
  const rest = ["e","f","g","h"].map(id => ({ id, categoryId: "food" }));
  assert.deepEqual(relatedProductChoices(viewed, [other, first, best, best, ...rest, featured, viewed]).map(item=>item.id), ["c","d","b","e"]);
  assert.deepEqual(relatedProductChoices(viewed,[other,viewed]), []);
});

test("only display a named drink volume and preserve the exact catalog title", () => {
  for (const volume of ["250 ml", "500 мл", "1L", "1,5 л", "1.5 l", "2 litr", "2 литр", "500\u00a0мл"]) {
    const displayName = "Klassik olma ichimligi " + volume;
    const split = splitDrinkTitleVolume(displayName, "DRINKS");
    assert.equal(split?.volume, volume);
    assert.equal(split.name + split.separator + split.volume, displayName);
    assert.equal(splitDrinkTitleVolume(displayName, "FAST_FOOD"), null);
  }
  for (const title of ["250 ml", "500 ml olma", "Set 500 ml + kola", "Choy XXL", "Choy 2 kg", "Choy"]) {
    assert.equal(splitDrinkTitleVolume(title, "DRINKS"), null);
  }
});

import {conciseLocalizedProductDetail} from "../lib/product-discovery.mjs";
test("Russian compact product cards omit untranslated preview text, retaining known Russian and Uzbek descriptions",()=>{
 assert.equal(conciseLocalizedProductDetail("Большой лаваш","Katta porsiyadagi achchiq lavash.",[],"ru"),"");
 assert.equal(conciseLocalizedProductDetail("Лаваш","Лаваш с сыром.",[],"ru"),"с сыром.");
 assert.equal(conciseLocalizedProductDetail("Lavash","Katta porsiya.",[],"uz"),"Katta porsiya.");
});
