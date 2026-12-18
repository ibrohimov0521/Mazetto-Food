export function PanelStartupRecovery() {
  return (
    <section id="mz-startup-fallback" hidden aria-labelledby="mz-startup-heading" style={{
      position: "fixed", inset: "auto 12px 12px", zIndex: 10000,
      maxWidth: 540, margin: "0 auto", padding: 18, borderRadius: 12,
      background: "Canvas", color: "CanvasText", border: "2px solid GrayText",
    }}>
      <h1 id="mz-startup-heading">Panel hali yuklanmadi</h1>
      <p>Sahifaning kerakli qismlari ochilmadi yoki yuklanish uzoq davom etyapti.</p>
      <p>To‘lovni qayta tasdiqlashdan oldin buyurtma tarixini tekshiring.</p>
      <button id="mz-startup-retry" type="button" style={{ minHeight: 44, padding: "0 14px" }}>Sahifani qayta yuklash</button>
      <p>Yordam kodi: MZ-UI-START</p>
    </section>
  );
}
