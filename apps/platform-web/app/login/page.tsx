"use client";

import { ArrowRight, LockKeyhole, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { login, OwnerSessionConflict } from "../../lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [ready, setReady] = useState(false);
  const [conflict, setConflict] = useState<OwnerSessionConflict | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => { setReady(true); if (new URLSearchParams(window.location.search).get("passwordChanged") === "1") setNotice("Parolingiz o'zgartirildi. Yangi parol bilan qayta kiring."); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await signIn();
  }

  async function signIn(token?: string) {
    if (!ready || pending) return;
    setPending(true);
    setError("");
    try {
      await login(identifier.trim(), password, token);
      setConflict(null);
      router.replace("/");
    } catch (caught) {
      if (caught instanceof OwnerSessionConflict) {
        setConflict(caught);
      } else {
        setConflict(null);
        setError(caught instanceof TypeError || (caught instanceof DOMException && caught.name === "TimeoutError") ? "Serverga ulanib bo‘lmadi. Qayta urinib ko‘ring." : caught instanceof Error ? caught.message : "Kirish amalga oshmadi.");
      }
    } finally { setPending(false); }
  }

  return <main className="login-page">
    <div className="login-brand"><span className="brand-mark"><img src="/best-team-logo.webp" alt="" /></span><span>BestTeam <strong>Control</strong></span></div>
    <section className="login-panel" aria-labelledby="login-title">
      <div className="login-icon"><ShieldCheck size={25} /></div>
      <p className="eyebrow">XUSUSI BOSHQARUV</p>
      <h1 id="login-title">Tizimga kirish</h1>
      <p className="muted">Restoranlar holati va faoliyatini boshqarish uchun egasi hisobidan kiring.</p>
      <form onSubmit={submit} method="post" className="form-stack" aria-busy={!ready || pending}>
      {notice && <p className="notice" role="status">{notice}</p>}
        <label>Login yoki telefon<input autoComplete="username" disabled={!ready || pending || !!conflict} value={identifier} onChange={event => setIdentifier(event.target.value)} required /></label>
        <label>Parol<input type="password" autoComplete="current-password" disabled={!ready || pending || !!conflict} value={password} onChange={event => setPassword(event.target.value)} required /></label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button primary full" disabled={!ready || pending || !!conflict} type="submit"><LockKeyhole size={16} />{pending ? "Tekshirilmoqda..." : "Kirish"}<ArrowRight size={16} /></button>
      </form>
      {conflict && <section className="login-conflict" aria-labelledby="session-conflict-title" role="alert">
        <h2 id="session-conflict-title">Bu hisob boshqa qurilmada ochiq</h2>
        <p className="muted">{conflict.device || "Noma’lum qurilma"}{conflict.signedInAt ? " · " + new Date(conflict.signedInAt).toLocaleString("uz-UZ") : ""}</p>
        <p>Bu qurilmada kirishni tasdiqlasangiz, oldingi sessiya yopiladi.</p>
        <div className="modal-actions"><button className="button subtle" type="button" disabled={pending} onClick={() => { setConflict(null); setPassword(""); }}>Bekor qilish</button><button className="button primary" type="button" disabled={pending} onClick={() => void signIn(conflict.token)}>Bu qurilmada kirish</button></div>
      </section>}
    </section>
  </main>;
}
