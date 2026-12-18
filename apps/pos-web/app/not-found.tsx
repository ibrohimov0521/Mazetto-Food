export default function PanelNotFound() {
  return (
    <main lang="uz" style={{ display: "grid", placeItems: "center", minHeight: "64vh", padding: 16 }}>
      <section aria-labelledby="mz-not-found-title" style={{ width: "min(100%, 500px)", border: "1px solid GrayText", borderRadius: 14, padding: 24, background: "Canvas", color: "CanvasText" }}>
        <h1 id="mz-not-found-title" style={{ marginTop: 0, fontSize: 24 }}>Sahifa topilmadi</h1>
        <p>Manzil o&apos;zgargan yoki sahifa endi mavjud emas.</p>
        <a href="/" style={{ textDecoration: "underline" }}>Bosh sahifaga</a>
        <p style={{ fontSize: 12, marginBottom: 0 }}>Yordam kodi: MZ-UI-NOTFOUND</p>
      </section>
    </main>
  );
}
