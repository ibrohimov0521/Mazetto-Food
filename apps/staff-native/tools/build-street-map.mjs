/**
 * Renders an existing regional Protomaps PMTiles extract to Android offline PNG tiles.
 * Requires lockfile packages pmtiles, @mapbox/vector-tile, pbf and sharp.
 * OSM-derived base map; keep the on-map OpenStreetMap attribution.
 * Does not fetch from public tile servers or accept GPS coordinates.
 */
import { open, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const req = createRequire(new URL("../../../package.json", import.meta.url));
const pnpm = new URL("../../../node_modules/.pnpm/", import.meta.url);
import { readdir } from "node:fs/promises";
const packages = await readdir(pnpm);
async function dep(name, prefix) {
  try { return await import(pathToFileURL(req.resolve(name)).href); }
  catch {
    const entry=packages.find(p=>p.startsWith(prefix));
    if (!entry) throw new Error(`Install workspace dependency ${name}`);
    const root = new URL(`${entry}/node_modules/${name}/`,pnpm);
    const local=createRequire(new URL("package.json",root));
    return import(pathToFileURL(local.resolve(name)).href);
  }
}
const [pmModule,vectorModule,pbfModule,sharpModule] = await Promise.all([
  dep("pmtiles","pmtiles@"), dep("@mapbox/vector-tile","@mapbox+vector-tile@"), dep("pbf","pbf@"), dep("sharp","sharp@"),
]);
const PMTiles = pmModule.PMTiles ?? pmModule.default?.PMTiles;
const VectorTile = vectorModule.VectorTile ?? vectorModule.default?.VectorTile;
const Pbf = pbfModule.default;
const sharp = sharpModule.default;
if (process.argv.length !== 4) throw new Error("Usage: build-street-map.mjs <tashkent.pmtiles> <asset-folder>");
const [source,target] = process.argv.slice(2);
const file=await open(source,"r");
const pm = new PMTiles({
  getKey:()=>path.resolve(source),
  getBytes:async (offset,length)=> {
    const data=new Uint8Array(length);
    const {bytesRead}=await file.read(data,0,length,offset);
    return {data:data.buffer.slice(0,bytesRead)};
  },
});
const z=14, n=2**z;
const x=(lon)=>Math.floor((lon+180)/360*n);
const y=(lat)=>Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n);
const xml=(s)=>String(s).replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"})[c]);
function shapes(layer, render) {
  if (!layer) return "";
  let out="";
  for(let i=0;i<layer.length;i++) {
    const f=layer.feature(i),k=f.properties.kind;
    const g=f.loadGeometry();
    const xy=(p)=>[Math.round(p.x*1024/layer.extent)/4,Math.round(p.y*1024/layer.extent)/4];
    out+=render(k,f,g,xy)??"";
  }
  return out;
}
function tileSvg(tile) {
  const vector=new VectorTile(new Pbf(new Uint8Array(tile.data)));
  const l=vector.layers;
  const shape=(g,xy,pol=false)=>g.map(line=>line.map((p,i)=>`${i?"L":"M"}${xy(p).join(" ")}`).join("")+(pol?"Z":"")).join("");
  const paths=(layer,opt)=>shapes(layer,(kind,f,g,xy)=>{
    const style=opt(kind,f);
    return style?`<path d="${shape(g,xy,f.type===3)}" ${style}/>`:"";
  });
  const land=paths(l.landuse,(k,f)=>f.type===3&&/park|garden|grass|forest|scrub|cemetery|recreation|wood/.test(k)
    ? 'fill="#dcebdc" fill-rule="evenodd"':null);
  const water=paths(l.water,(_k,f)=>f.type===3?'fill="#bedce3" fill-rule="evenodd"':'fill="none" stroke="#bedce3" stroke-width="2"');
  const minor=paths(l.roads,(k,f)=> f.type===2&&/minor|other|path|rail/.test(k)
    ? 'fill="none" stroke="#fffdf8" stroke-width="1.1"':null);
  const major=paths(l.roads,(k,f)=> f.type===2&&/major|highway|medium/.test(k)
    ? `fill="none" stroke="${k==="highway"?"#edc98c":"#fff6da"}" stroke-width="${k==="highway"?3.2:2.1}"`:null);
  const labels=shapes(l.places,(k,f,g,xy)=>{
    const name=f.properties["name:uz"]??f.properties.name;
    if (!name||!g[0]?.[0]||!["locality","neighbourhood","suburb","borough"].includes(k)) return null;
    const [a,b]=xy(g[0][0]);
    if (a<20||a>236||b<16||b>240) return null;
    return `<text x="${a}" y="${b}" font-size="9" font-family="sans-serif" text-anchor="middle" fill="#576f66">${xml(name).slice(0,100)}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#edf0e6"/><g stroke-linecap="round" stroke-linejoin="round">${land}${water}${minor}${major}${labels}</g></svg>`;
}
const header=await pm.getHeader();
const bounds=[69.08,41.12,69.48,41.46];
if(header.minLon>bounds[0]+.001||header.minLat>bounds[1]+.001||
  header.maxLon<bounds[2]-.001||header.maxLat<bounds[3]-.001||header.maxZoom<z) throw new Error("Wrong map extract");
const manifest=[];
try {
  const folder=path.join(target,"mazetto-map","14");
  await mkdir(folder,{recursive:true});
  for(let a=x(bounds[0]);a<=x(bounds[2]);a++) for(let b=y(bounds[3]);b<=y(bounds[1]);b++) {
    const tile=await pm.getZxy(z,a,b);
    if(!tile) continue;
    const name=`${a}_${b}.png`;
    await sharp(Buffer.from(tileSvg(tile))).png({palette:true,compressionLevel:9}).toFile(path.join(folder,name));
    manifest.push(name);
  }
  if(manifest.length<200) throw new Error("Incomplete Tashkent tile extract");
  await writeFile(path.join(folder,"manifest.txt"),manifest.join("\n")+"\n");
  console.log(`Generated ${manifest.length} attribution-ready offline street tiles.`);
} finally { await file.close(); }
