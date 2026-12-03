import { deflateSync } from "node:zlib";

type WidgetOption = { name: string; price: number };
type WidgetProduct = {
  id: string;
  revision: string;
  name: string;
  price: number;
  variants: WidgetOption[];
  modifiers: (WidgetOption & { min: number; max: number })[];
};

export function buildTelegramMenuWidget(
  products: WidgetProduct[],
): string | null {
  const cards = products
    .filter((product) => /^[A-Za-z0-9_-]{1,26}$/.test(product.id))
    .map((product) => ({
      id: product.id,
      revision: product.revision.slice(0, 8),
      name: product.name.slice(0, 60),
      price: product.price,
      variants: product.variants.map(({ name, price }) => ({
        name: name.slice(0, 44),
        price,
      })),
      modifiers: product.modifiers.map(({ name, price, min, max }) => ({
        name: name.slice(0, 44),
        price,
        min,
        max,
      })),
    }));
  if (!cards.length) return null;

  const catalogue = JSON.stringify(cards).replace(/</g, "\\u003c");
  const html = `<!doctype html><html lang="uz"><style>
body{margin:0;font:14px system-ui;color:var(--tg-theme-text-color,#103934)}
main{padding:12px 12px 18px}
h2{margin:0 0 10px;font-size:20px}
h3{margin:12px 0 8px;font-size:17px}
section{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
button{border:0;border-radius:14px;padding:8px 10px;background:var(--tg-theme-secondary-bg-color,#e5efeb);color:inherit}
button[aria-pressed="true"],#add{background:#ffd633;color:#172c28;font-weight:700}
.row{display:flex;gap:6px;align-items:center;margin:5px 0}
.row span:first-child{flex:1}
#add{flex:1}
#status{min-height:18px;margin:6px 0 0}
</style><main>
<h2>Mazetto tezkor menyusi</h2>
<section id="products" aria-label="Taomlar"></section>
<h3 id="title"></h3>
<section id="variants" aria-label="Mahsulot turlari"></section>
<div id="extras"></div>
<div class="row" id="quantity"></div>
<div class="row"><button id="add" type="button">Savatga qo‘shish</button></div>
<p id="status" role="status"></p>
</main><script>
const menu = ${catalogue};
const widget = window.TelegramWidget;
const byId = id => document.getElementById(id);
const money = price => new Intl.NumberFormat("uz-UZ").format(price) + " so‘m";
let index = 0, variant = 0, count = 1, extras = [], pending = false, operation = "";
function button(label, action, selected) {
  const node = document.createElement("button");
  node.type = "button";
  node.textContent = label;
  if (selected !== undefined) node.setAttribute("aria-pressed", String(selected));
  node.addEventListener("click", () => { if (!pending) action(); });
  return node;
}
function select(indexToOpen) {
  index = indexToOpen; variant = 0; count = 1;
  extras = menu[index].modifiers.map(item => item.min);
  redraw();
}
function redraw(note = "") {
  operation = "";
  const product = menu[index];
  byId("products").replaceChildren(...menu.map((item, i) => button(item.name, () => select(i), i === index)));
  byId("title").textContent = product.name;
  byId("variants").replaceChildren(...product.variants.map((item, i) => button(item.name, () => { variant = i; redraw(); }, variant === i)));
  const extraRows = product.modifiers.map((item, i) => {
    const row = document.createElement("div");
    row.className = "row";
    const label = document.createElement("span");
    label.textContent = item.name + " · " + money(item.price);
    row.append(label, button("−", () => { extras[i] = Math.max(item.min, extras[i] - 1); redraw(); }),
      String(extras[i]), button("+", () => { extras[i] = Math.min(item.max, extras[i] + 1); redraw(); }));
    return row;
  });
  byId("extras").replaceChildren(...extraRows);
  byId("quantity").replaceChildren(button("−", () => { count = Math.max(1, count - 1); redraw(); }),
    String(count), button("+", () => { count = Math.min(99, count + 1); redraw(); }));
  const extrasPrice = product.modifiers.reduce((total, item, i) => total + item.price * extras[i], 0);
  byId("add").textContent = "Savatga · " + money(((product.variants[variant]?.price ?? product.price) + extrasPrice) * count);
  byId("status").textContent = note;
}
byId("add").addEventListener("click", async () => {
  if (pending) return;
  if (!operation) operation = Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => n.toString(16).padStart(2,"0")).join("");
  const product = menu[index];
  const modifiers = extras.map(value => value.toString(36).padStart(2,"0")).join("");
  const request = [product.id, product.revision, variant, count, modifiers, operation].join(":");
  pending = true;
  byId("status").textContent = "Savatga qo‘shilmoqda…";
  try {
    const answer = JSON.parse((await widget.request(request)).result);
    if (answer.accepted) operation = "";
    byId("status").textContent = answer.message;
  } catch {
    byId("status").textContent = "Javob kelmadi. Yana urinib ko‘ring.";
  } finally {
    pending = false;
  }
});
select(0);
widget.ready();
</script></html>`;
  if (
    Buffer.byteLength(html) > 32768 ||
    deflateSync(html, { level: 9 }).length > 4096
  )
    return null;
  return html;
}
