import { createServer } from "node:http";
export const category = { id:"fixture-lavash", code:"LAVASH", name:"Lavashlar", miniCategories:[] };
const general = { category, categoryId: category.id, imageUrl:"/menu-media/source/products/kurinniy-lavash.webp", sellingPrice:"25000" };
const small = { id:"small", name:"Kichik", sellingPrice:"25000", isDefault:true };
const wide = { id:"large", name:"Katta", sellingPrice:"31000", isDefault:false };
const optional = { isRequired:false, minSelect:0, maxSelect:1, modifier:{ id:"no-sauce", name:"Soussiz", price:"0" } };
export const catalog = [
  { ...general, id:"fixture-optional", name:"Sinov lavash", variants:[small], modifiers:[optional] },
  { ...general, id:"fixture-size", name:"Variantli lavash", variants:[small,wide], modifiers:[] },
  { ...general, id:"fixture-required", name:"Majburiy lavash", variants:[], modifiers:[{...optional,isRequired:true,minSelect:1}] },
];
export function startCatalogFixture(port = 4025) {
  return createServer((request,response) => {
    if (request.method !== "GET") { response.writeHead(405); return response.end(); }
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const product = path.startsWith("/api/v1/customer/menu/products/") ? catalog.find(({id})=>path.endsWith("/"+id)) : undefined;
    const data = path === "/api/v1/customer/menu/products" ? catalog :
      path === "/api/v1/customer/menu/categories" ? [category] :
      path === "/api/v1/customer/home" ? { heroSlides:[], promotions:[] } : product ?? [];
    response.setHeader("Content-Type","application/json");
    response.end(JSON.stringify({ success:true, data }));
  }).listen(port, "127.0.0.1");
}
if (process.argv[1]?.endsWith("/customer-order-flow-fixture.mjs")) startCatalogFixture(Number(process.argv[2] ?? 4025));
