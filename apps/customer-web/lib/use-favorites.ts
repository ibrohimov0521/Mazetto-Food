"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "./api";
import type { CustomerProfileSession } from "./cart";

const guestKey = "mazetto.customer.favorites";
const cleanIds = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string" && id.length > 0))] : [];
const apply = (ids: string[], id: string, value: boolean) => value ? [...new Set([...ids, id])] : ids.filter(item => item !== id);
type Account = { id: string; token: string; ids: string[]; confirmed: string[]; ready: boolean; error: boolean; pending: Set<string> };

export function useFavorites(customer: CustomerProfileSession | null, customerReady: boolean, locale: string, notify: (message:string)=>void) {
  const id = customer?.id;
  const token = customer?.accessToken;
  const [guest, setGuest] = useState<string[]>([]);
  const guestRef = useRef<string[]>([]);
  const [guestLoaded, setGuestLoaded] = useState(false);
  const active = useRef<Account | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [retry, setRetry] = useState(0);
  const isRu = locale === "ru";
  const message = (saved: boolean) => isRu ? saved ? "Добавлено в избранное" : "Удалено из избранного" : saved ? "Sevimlilarga qo‘shildi" : "Sevimlilardan olib tashlandi";
  const failure = isRu ? "Не удалось обновить избранное. Повторите попытку." : "Sevimlilarni yangilab bo‘lmadi. Qayta urinib ko‘ring.";

  useEffect(() => {
    try { guestRef.current = cleanIds(JSON.parse(localStorage.getItem(guestKey) ?? "[]")); } catch { guestRef.current = []; }
    setGuest(guestRef.current); setGuestLoaded(true);
  }, []);
  useEffect(() => {
    if (!customerReady || !id || !token) { active.current = null; setAccount(null); return; }
    const controller = new AbortController();
    const scope: Account = { id, token, ids: [], confirmed: [], ready:false, error:false, pending:new Set() };
    active.current = scope; setAccount({...scope});
    void apiFetch<{productIds:string[]}>("/customer/me/favorites", {accessToken:token, signal:controller.signal})
      .then(result => {
        if (active.current !== scope) return;
        if (!Array.isArray(result.productIds)) throw new Error("Invalid favorites");
        scope.ids=cleanIds(result.productIds);scope.confirmed=scope.ids;scope.ready=true;setAccount({...scope});
      }).catch(() => {
        if (active.current !== scope || controller.signal.aborted) return;
        scope.error=true;setAccount({...scope});
      });
    return () => { controller.abort(); if(active.current===scope) active.current=null; };
  }, [customerReady,id,token,retry]);

  const current = account?.id===id && account?.token===token ? account : null;
  const guestMode = customerReady && !customer;
  const ready = guestMode ? guestLoaded : Boolean(current?.ready);
  const error = Boolean(current?.error);
  const favoriteIds = guestMode ? guest : current?.ids ?? [];
  const retryFavorites = () => setRetry(value=>value+1);
  function toggleFavorite(productId: string) {
    if (!customerReady) return;
    if (guestMode) {
      if (!guestLoaded) return;
      const next = !guestRef.current.includes(productId);
      const updated = apply(guestRef.current,productId,next);
      try { localStorage.setItem(guestKey,JSON.stringify(updated)); } catch { notify(failure);return; }
      guestRef.current=updated;setGuest(updated);notify(message(next));return;
    }
    const scope=active.current;
    if (!scope || scope.id!==id || scope.token!==token || scope.pending.has(productId)) return;
    if (scope.error) { retryFavorites();notify(failure);return; }
    if (!scope.ready) return;
    const previous=scope.ids.includes(productId);
    const next=!previous;
    scope.pending.add(productId);scope.ids=apply(scope.ids,productId,next);setAccount({...scope,pending:new Set(scope.pending)});
    void apiFetch<{productId:string;favorite:boolean}>("/customer/me/favorites/"+encodeURIComponent(productId),{accessToken:scope.token,method:next?"PUT":"DELETE"})
      .then(result=>{
        if(active.current!==scope)return;
        if(result.productId!==productId || result.favorite!==next)throw new Error("Unexpected favorite response");
        scope.confirmed=apply(scope.confirmed,productId,next);notify(message(next));
      }).catch(()=>{
        if(active.current!==scope)return;
        scope.ids=apply(scope.ids,productId,previous);notify(failure);
      }).finally(()=>{
        if(active.current!==scope)return;
        scope.pending.delete(productId);setAccount({...scope,pending:new Set(scope.pending)});
      });
  }
  return {favoriteIds, favoriteCount:guestMode?guest.length:current?.confirmed.length??0, favoriteReady:ready, favoriteError:error, retryFavorites, toggleFavorite,
    favoriteDisabled:(productId:string)=>!customerReady || (!ready && !error) || Boolean(current?.pending.has(productId)),
    isFavorite:(productId:string)=>favoriteIds.includes(productId)};
}
