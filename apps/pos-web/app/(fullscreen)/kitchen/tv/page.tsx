"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../../../../lib/api";
import styles from "./board.module.css";

type Queues = { queued: string[]; ready: string[] };
const blank: Queues = { queued: [], ready: [] };

export default function KitchenTvPage() {
  const [queues, setQueues] = useState<Queues>(blank);

  useEffect(() => {
    let stopped = false;
    let next: ReturnType<typeof setTimeout> | undefined;
    let active: AbortController | undefined;
    let lastSuccess = 0;
    async function refresh() {
      active = new AbortController();
      const deadline = setTimeout(() => active?.abort(), 4500);
      try {
        const result = await apiFetch<Queues>("/kitchen/tv-board", { cache: "no-store", signal: active.signal });
        if (stopped) return;
        if (!Array.isArray(result.queued) || !Array.isArray(result.ready)) throw new Error("Invalid queue");
        lastSuccess = Date.now();
        setQueues(result);
      } catch (error) {
        if (!stopped && (Date.now() - lastSuccess >= 30000 ||
          (error instanceof Error && "status" in error && error.status === 403))) setQueues(blank);
      } finally {
        clearTimeout(deadline);
        if (!stopped) next = setTimeout(refresh, 4000);
      }
    }
    void refresh();
    return () => {
      stopped = true;
      active?.abort();
      if (next) clearTimeout(next);
    };
  }, []);

  return (
    <main className={styles.board} aria-label="Oshxona buyurtmalari">
      <Column title="Navbatda" orders={queues.queued} />
      <Column title="Tayyor" orders={queues.ready} ready />
    </main>
  );
}

function Column({ title, orders, ready = false }: { title: string; orders: string[]; ready?: boolean }) {
  const [page, setPage] = useState(0);
  const pageSize = 12;
  const pages = Math.max(1, Math.ceil(orders.length / pageSize));
  useEffect(() => {
    if (pages < 2) return;
    const timer = setInterval(() => setPage((value) => (value + 1) % pages), 8000);
    return () => clearInterval(timer);
  }, [pages]);
  const start = (page % pages) * pageSize;
  return (
    <section className={`${styles.column} ${ready ? styles.ready : ""}`} aria-label={title}>
      <h1>{title}</h1>
      {orders.length ? (
        <ul className={styles.orders}>
          {orders.slice(start, start + pageSize).map((number, index) => <li key={number + ":" + index}>{number}</li>)}
        </ul>
      ) : <p className={styles.empty} aria-label="Buyurtma yo'q">—</p>}
    </section>
  );
}
