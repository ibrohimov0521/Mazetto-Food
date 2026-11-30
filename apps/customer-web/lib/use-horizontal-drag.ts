"use client";

import { useRef, type MouseEvent, type PointerEvent } from "react";

export function useHorizontalDrag() {
  const gesture = useRef<{ id: number; startX: number; startScroll: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  function end(event: PointerEvent<HTMLElement>) {
    if (gesture.current?.id !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    delete event.currentTarget.dataset.dragging;
    gesture.current = null;
  }

  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      suppressClick.current = false;
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      gesture.current = { id: event.pointerId, startX: event.clientX, startScroll: event.currentTarget.scrollLeft, moved: false };
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      const start = gesture.current;
      if (!start || start.id !== event.pointerId) return;
      const distance = event.clientX - start.startX;
      if (!start.moved && Math.abs(distance) < 6) return;
      if (!start.moved) {
        start.moved = true;
        suppressClick.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.dataset.dragging = "true";
      }
      event.preventDefault();
      event.currentTarget.scrollLeft = start.startScroll - distance;
    },
    onPointerUp: end,
    onPointerCancel: end,
    onPointerLeave(event: PointerEvent<HTMLElement>) {
      if (!gesture.current?.moved) end(event);
    },
    onDragStart(event: MouseEvent<HTMLElement>) { event.preventDefault(); },
    onClickCapture(event: MouseEvent<HTMLElement>) {
      if (suppressClick.current && event.detail > 0) {
        event.preventDefault();
        event.stopPropagation();
        suppressClick.current = false;
      }
    },
  };
}
