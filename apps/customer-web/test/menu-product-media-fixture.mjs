// Read-only SSR fixture for menu-product-media.qa.mjs. Start this on loopback
// and point the local Next instance's CUSTOMER_SEO_API_URL at its /api/v1.
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

export const category={id:"drinks",code:"DRINKS",name:"Ichimliklar",miniCategories:[]};
export const products=[
  {id:"fixture-classic",name:"Классический яблочный напиток 500 мл",description:"Добавлен яблочный сок. Полный состав в описании товара.",
    sellingPrice:"1200000",variants:[{id:"large",name:"500 мл",isDefault:true,sellingPrice:"1200000"},{id:"small",name:"250 мл",sellingPrice:"7000"}]},
  {id:"fixture-short",name:"Sinov suv 250 ml",description:null,sellingPrice:"7000",variants:[]},
].map(product=>({...product,categoryId:category.id,category,modifiers:[],imageUrl:"/menu-media/source/products/chizburger.webp"}));

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const port=Number(process.argv[2]??4108);
  if(!Number.isInteger(port)||port<1024||port>65535)throw new Error("Invalid local fixture port");
  createServer((req,res)=>{
    if(req.method!=="GET"){res.writeHead(405).end();return;}
    const path=new URL(req.url,"http://127.0.0.1").pathname;
    const data=path.endsWith("/menu/categories")?[category]:path.endsWith("/menu/products")?products:[];
    res.setHeader("Content-Type","application/json");
    res.end(JSON.stringify({success:true,data}));
  }).listen(port,"127.0.0.1");
}
