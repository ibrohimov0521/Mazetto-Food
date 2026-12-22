import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
test("11 food category illustrations are light, distinct, isolated assets",()=>{
 const names=["lavash","chicken-lavash","burger","chicken-burger","hot-dog","doner","bowls","snacks","drinks","sauces","sets"];
 const images=names.map(name=>readFileSync(new URL("../public/category-art/"+name+".svg",import.meta.url),"utf8"));
 assert.equal(new Set(images).size,11);
 for(const svg of images){assert.match(svg,/^<svg[^>]+viewBox="0 0 100 80"/);assert.ok(svg.length<10000);assert.doesNotMatch(svg,/<(?:image|script|foreignObject)\b|href=/i);}
});
