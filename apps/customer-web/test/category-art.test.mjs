import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
const names=["lavash","chicken-lavash","burger","chicken-burger","hot-dog","doner","blyudalar","fast-food","drinks","sauces","sets"];
function readArt(name,budget) {
 const image=readFileSync(new URL("../public/studio-art/"+name+".webp",import.meta.url));
 assert.equal(image.subarray(0,4).toString(),"RIFF");
 assert.equal(image.subarray(8,12).toString(),"WEBP");
 assert.equal(image.subarray(12,16).toString(),"VP8X","Extended WebP with alpha expected");
 assert.ok((image[20]&0x10)!==0,"Real alpha channel required: "+name);
 assert.ok(image.length<=budget,name+" exceeds network budget");
 return image;
}
test("Studio photoreal category cutouts have alpha, distinct imagery and strict transfer budget",()=>{
 const images=names.map(name=>readArt(name,16000));
 assert.equal(new Set(images.map(x=>x.toString("base64"))).size,names.length);
 assert.ok(images.reduce((total,x)=>total+x.length,0)<=176000);
});
test("Studio hero variants are transparent, responsive and budgeted",()=>{
 const compact=readArt("hero-compact",32000),small=readArt("hero-small",90000),wide=readArt("hero-wide",200000);
 assert.ok(compact.length<small.length&&small.length<wide.length);
});
