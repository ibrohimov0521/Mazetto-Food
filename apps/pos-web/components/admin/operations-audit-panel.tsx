"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/api";
import { formatDateTime } from "../../lib/order-display";
import { Card, CardBody, CardHeader } from "../admin-ui/card";

type Moment = {
  at: string | null;
  actor: {
    id: string;
    name: string | null;
    kind: "EMPLOYEE" | "ACCOUNT";
  } | null;
};
type OrderAudit = {
  type: string;
  milestones: Record<
    "created" | "accepted" | "preparing" | "ready" | "served" | "completed",
    Moment
  >;
  kitchen?: (Moment & {
    event: "HANDOFF" | "READY";
    ticket: { ticketNumber: string; revisionNumber: number };
  })[];
};
type ShiftAudit = {
  opened: Moment;
  closed: Moment;
  counts: {
    linked: number;
    completed: number;
    cancelled: number;
    paid: number;
  };
  orderCountAtClose: number | null;
};

function useAudit<T>(path: string, refreshToken: number) {
  const [result, setResult] = useState<{
    path: string;
    refreshToken: number;
    data: T | null;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    void apiFetch<T>(path, {
      cache: "no-store",
      signal: controller.signal,
    }).then(
      (data) => {
        if (!controller.signal.aborted) setResult({ path, refreshToken, data });
      },
      () => {
        if (!controller.signal.aborted)
          setResult({ path, refreshToken, data: null });
      },
    );
    return () => controller.abort();
  }, [path, refreshToken]);
  return result?.path === path && result.refreshToken === refreshToken
    ? result.data
    : undefined;
}

function Entry({ label, at, actor }: Moment & { label: string }) {
  return (
    <div className="grid gap-0.5 border-b border-mz-border py-2 text-sm last:border-0 sm:grid-cols-[minmax(9rem,1fr)_1fr_1fr] sm:gap-3">
      <dt className="font-semibold text-mz-text">{label}</dt>
      <dd>
        {at ? (
          <time dateTime={at}>{formatDateTime(at)}</time>
        ) : (
          "Vaqt qayd etilmagan"
        )}
      </dd>
      <dd className="break-words text-mz-text-muted">
        {actor
          ? (actor.name ??
            (actor.kind === "EMPLOYEE"
              ? `Xodim ID: ${actor.id}`
              : `Hisob ID: ${actor.id}`))
          : "Mas’ul qayd etilmagan"}
      </dd>
    </div>
  );
}

function Loading({ unavailable }: { unavailable: boolean }) {
  return (
    <p className="text-sm text-mz-text-muted" role="status">
      {unavailable
        ? "Tarixni yuklab bo‘lmadi. Yangilab ko‘ring."
        : "Tarix yuklanmoqda…"}
    </p>
  );
}

export function OrderAuditPanel({
  id,
  revision,
}: {
  id: string;
  revision: number;
}) {
  const audit = useAudit<OrderAudit>(
    `/operations-history/orders/${encodeURIComponent(id)}`,
    revision,
  );
  const handoff = audit?.kitchen
    ?.filter((entry) => entry.event === "HANDOFF")
    .at(-1);
  return (
    <Card>
      <CardHeader
        title="Buyurtma bosqichlari"
        description="Faqat tizimda saqlangan vaqt va mas’ullar."
      />
      <CardBody>
        {audit?.milestones ? (
          <>
            <dl>
              <Entry label="Yaratildi" {...audit.milestones.created} />
              <Entry label="Qabul qilindi" {...audit.milestones.accepted} />
              <Entry
                label="Tayyorlash boshlandi"
                {...audit.milestones.preparing}
              />
              <Entry label="Tayyor bo‘ldi" {...audit.milestones.ready} />
              {audit.kitchen ? (
                <Entry
                  label={"So\u2018nggi oshxona topshiruvi"}
                  at={handoff?.at ?? null}
                  actor={handoff?.actor ?? null}
                />
              ) : null}
              <Entry
                label={
                  audit.type === "DELIVERY" ? "Kuryer yo‘lga chiqdi" : "Berildi"
                }
                {...audit.milestones.served}
              />
              <Entry
                label={
                  audit.type === "DELIVERY"
                    ? "Yetkazish yakunlandi"
                    : "Yakunlandi"
                }
                {...audit.milestones.completed}
              />
            </dl>
            {audit.kitchen?.length ? (
              <details className="mt-2 border-t border-mz-border pt-2">
                <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">
                  Oshxona chiptalaridagi amallar
                </summary>
                <dl>
                  {audit.kitchen.map((row, i) => (
                    <Entry
                      key={i}
                      {...row}
                      label={`#${row.ticket.ticketNumber} · ${row.event === "HANDOFF" ? "Oshxonadan topshirildi" : "Tayyor bo‘ldi"}`}
                    />
                  ))}
                </dl>
              </details>
            ) : null}
          </>
        ) : (
          <Loading unavailable={audit !== undefined} />
        )}
      </CardBody>
    </Card>
  );
}

export function ShiftAuditPanel({ id }: { id: string }) {
  const audit = useAudit<ShiftAudit>(
    `/operations-history/shifts/${encodeURIComponent(id)}`,
    0,
  );
  return (
    <Card>
      <CardHeader
        title="Smena auditi"
        description="Ochilishi, yopilishi va smenaga bog‘langan buyurtmalar."
      />
      <CardBody>
        {audit?.counts ? (
          <>
            <dl>
              <Entry label="Ochildi" {...audit.opened} />
              <Entry label="Yopildi" {...audit.closed} />
            </dl>
            <p className="mt-2 text-sm">
              Jami {audit.counts.linked} · Yakunlangan {audit.counts.completed}{" "}
              · Bekor {audit.counts.cancelled} · To‘langan {audit.counts.paid}
            </p>
            {audit.orderCountAtClose !== null ? (
              <p className="mt-1 text-xs text-mz-text-muted">
                Yopish paytida qayd etilgan buyurtmalar:{" "}
                {audit.orderCountAtClose}
              </p>
            ) : null}
          </>
        ) : (
          <Loading unavailable={audit !== undefined} />
        )}
      </CardBody>
    </Card>
  );
}
