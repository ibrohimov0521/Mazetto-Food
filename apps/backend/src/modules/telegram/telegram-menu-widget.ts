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
<section id="tabs" aria-label="Bo‘limlar"></section>
<div id="catalog">
<section id="products" aria-label="Taomlar"></section>
<h3 id="title"></h3>
<section id="variants" aria-label="Mahsulot turlari"></section>
<div id="extras"></div>
<div class="row" id="quantity"></div>
<div class="row"><button id="add" type="button">Savatga qo‘shish</button></div>
</div>
<div id="details"></div>
<p id="status" role="status"></p>
</main><script>
const menu = ${catalogue};
const widget = window.TelegramWidget;
const byId = id => document.getElementById(id);
const money = price => new Intl.NumberFormat("uz-UZ").format(price) + " so‘m";
let currentTab = "menu";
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
function setTab(tab) {
  currentTab = tab;
  byId("catalog").style.display = tab === "menu" ? "" : "none";
  byId("details").replaceChildren();
  byId("status").textContent = "";
  byId("tabs").replaceChildren(
    button("Taomlar", () => setTab("menu"), tab === "menu"),
    button("Savat", () => setTab("cart"), tab === "cart"),
    button("Buyurtmalar", () => setTab("orders"), tab === "orders")
  );
  if (tab === "cart") ask("cart:0", drawCart);
  if (tab === "orders") ask("orders", result => drawOrders(result.orders));
}
function line(label) {
  const node = document.createElement("p");
  node.textContent = label;
  return node;
}
async function ask(command, show) {
  if (pending) return;
  pending = true;
  byId("status").textContent = "Yuklanmoqda…";
  try {
    const result = JSON.parse((await widget.request(command)).result);
    byId("status").textContent = result.message || result.notice || "";
    if (result.message) return;
    show(result);
  } catch {
    byId("status").textContent = "Javob kelmadi. Qayta urinib ko‘ring.";
  } finally {
    pending = false;
  }
}
function drawCart(view) {
  const details = byId("details");
  if (!view.count) { details.replaceChildren(line("Savat bo‘sh.")); return; }
  let address = "-";
  function render() {
    details.replaceChildren(...view.items.map(([name, quantity], i) => {
      const row = document.createElement("div");
      row.className = "row";
      const label = document.createElement("span");
      label.textContent = name;
      const edit = operation => ask(["edit", view.view, i, operation].join(":"), drawCart);
      row.append(label, button("−", () => edit("dec")), String(quantity));
      if (quantity < 99) row.append(button("+", () => edit("inc")));
      row.append(button("O‘chirish", () => edit("remove")));
      return row;
    }));
    const pages = document.createElement("section");
    if (view.page > 0) pages.append(button("Oldingi", () => ask("cart:" + (view.page - 1), drawCart)));
    if (view.page < view.lastPage) pages.append(button("Keyingi", () => ask("cart:" + (view.page + 1), drawCart)));
    details.append(pages, line("Jami: " + money(Number(view.total))));
    const choices = document.createElement("section");
    choices.append(button("Olib ketish", () => { address = "-"; render(); }, address === "-"));
    view.addresses.forEach((name, i) => choices.append(button(name, () => { address = String(i); render(); }, String(i) === address)));
    if (view.branches.some(([, , delivery]) => delivery)) {
      choices.append(button("📍 Hozirgi joylashuv", () => { address = "gps"; render(); }, address === "gps"));
    }
    details.append(choices);
    const branches = document.createElement("section");
    view.branches.forEach(([name, pickup, delivery], i) => {
      if (address === "-" ? pickup : delivery) {
        branches.append(button(name, () => address === "gps"
          ? ask(["location", view.view, i].join(":"), () => {})
          : ask(["quote", view.view, i, address].join(":"), result => drawQuote(result.quote))));
      }
    });
    details.append(branches);
    if (!branches.childNodes.length) details.append(line("Bu usul uchun hozir ochiq filial yo‘q."));
  }
  render();
}
function drawQuote(quote) {
  const details = byId("details");
  const confirm = button("Buyurtmani tasdiqlash", () => ask("confirm:" + quote.ref, result => {
    details.replaceChildren(line(result.order.number + " · " + result.order.status),
      button("Holatini ko‘rish", () => setTab("orders")));
  }));
  details.replaceChildren(line(quote.delivery ? quote.address : "Filialdan olib ketish"),
    line("Yetkazish: " + money(quote.deliveryFee)),
    line("Jami: " + money(quote.total) + " · Naqd"), confirm,
    button("Savatga qaytish", () => setTab("cart")));
}
function drawOrders(orders) {
  byId("details").replaceChildren(
    ...orders.map(order => line(order.number + " · " + order.status)),
    ...(orders.length ? [] : [line("Hali buyurtma yo‘q.")]),
    button("Yangilash", () => setTab(currentTab))
  );
}
select(0);
setTab("menu");
widget.ready();
</script></html>`;
  if (
    Buffer.byteLength(html) > 32768 ||
    deflateSync(html, { level: 9 }).length > 4096
  ) {
    return cards.length > 1
      ? buildTelegramMenuWidget(products.slice(0, -1))
      : null;
  }
  return html;
}
