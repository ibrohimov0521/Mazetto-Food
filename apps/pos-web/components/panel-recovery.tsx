"use client";

type RecoveryProps = {
  scope: "page" | "application";
  retry: () => void;
};

export function PanelRecovery({ scope, retry }: RecoveryProps) {
  const title = scope === "page" ? "Bo‘lim ochilmadi" : "Mazetto paneli ochilmadi";
  return (
    <main lang="uz" style={{ display: "grid", placeItems: "center", minHeight: "64vh", padding: 16 }}>
      <section aria-labelledby="mz-error-title" style={{ width: "min(100%, 500px)", border: "1px solid GrayText", borderRadius: 14, padding: 24, background: "Canvas", color: "CanvasText" }}>
        <h1 id="mz-error-title" style={{ marginTop: 0, fontSize: 24 }}>{title}</h1>
        <p>Sahifani qayta oching yoki bosh sahifaga qayting.</p>
        <p>Agar xato to‘lov tasdiqlanayotganda chiqqan bo‘lsa, qayta to‘lashdan oldin buyurtma tarixini tekshiring.</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
          <button type="button" onClick={retry} style={{ minHeight: 44, padding: "0 14px", borderRadius: 8, background: "#004f55", color: "#fff" }}>Qayta ochish</button>
          {/* Next's retry can keep the same broken application modules after an update. */}
          <button type="button" onClick={() => window.location.reload()} style={{ minHeight: 44, padding: "0 14px", borderRadius: 8, border: "1px solid GrayText", color: "CanvasText", background: "Canvas" }}>Sahifani yangilash</button>
          {/* Full navigation, not a client router transition dependent on a shared chunk. */}
          <a href="/" style={{ padding: 8, textDecoration: "underline" }}>Bosh sahifaga</a>
        </div>
        <p style={{ fontSize: 12, marginBottom: 0 }}>Yordam kodi: {scope === "page" ? "MZ-UI-PAGE" : "MZ-UI-ROOT"}</p>
      </section>
    </main>
  );
}
