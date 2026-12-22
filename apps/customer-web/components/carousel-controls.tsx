"use client";

import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { useHorizontalDrag } from "@/lib/use-horizontal-drag";
import { useEffect, useEffectEvent, useId, useRef, useState, type ReactNode } from "react";

const rotationMs = 3000;

export function useCarouselRotation(available: boolean, advance: () => void, interval: number | null = rotationMs) {
  const ref = useRef<HTMLElement>(null);
  const [inView, setInView] = useState(false);
  const [visible, setVisible] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [userPlaying, setUserPlaying] = useState<boolean | null>(null);
  const [hovering, setHovering] = useState(false);
  const [focused, setFocused] = useState(false);
  const [touching, setTouching] = useState(false);
  const onTick = useEffectEvent(advance);
  const playing = userPlaying ?? !reducedMotion;
  const rotating = available && playing && visible && inView && !hovering && !focused && !touching;

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onMotion = () => setReducedMotion(media.matches);
    const onVisibility = () => setVisible(!document.hidden);
    onMotion();
    onVisibility();
    media.addEventListener("change", onMotion);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      media.removeEventListener("change", onMotion);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => setInView(Boolean(entry?.isIntersecting)), { threshold: 0.3 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [available]);

  useEffect(() => {
    if (!rotating || interval === null) return;
    const timer = window.setInterval(() => onTick(), interval);
    return () => window.clearInterval(timer);
  }, [rotating, interval]);

  return {
    ref,
    rotating,
    playing,
    toggle: () => setUserPlaying(!playing),
    events: {
      onMouseEnter: () => setHovering(window.matchMedia("(hover: hover)").matches),
      onMouseLeave: () => setHovering(false),
      onFocusCapture: () => setFocused(true),
      onBlurCapture: (event: React.FocusEvent<HTMLElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      },
      onTouchStart: () => setTouching(true),
      onTouchEnd: () => setTouching(false),
      onTouchCancel: () => setTouching(false),
    },
  };
}

export function CarouselControls({ trackId, playing, onToggle, onMove, summary, className = "" }: {
  trackId?: string;
  playing: boolean;
  onToggle: () => void;
  onMove: (direction: -1 | 1) => void;
  summary?: string;
  className?: string;
}) {
  const t = useTranslations("Customer");
  return (
    <div className={"mf-carousel-controls " + className}>
      <button aria-controls={trackId} aria-label={t("oldingi_slayd_f6129426")} onClick={() => onMove(-1)} type="button">
        <ChevronLeft aria-hidden="true" size={17} />
      </button>
      {summary ? <span className="mf-carousel-count" aria-hidden="true">{summary}</span> : null}
      <button aria-controls={trackId} aria-label={t("keyingi_slayd_98327368")} onClick={() => onMove(1)} type="button">
        <ChevronRight aria-hidden="true" size={17} />
      </button>
      <button aria-controls={trackId} aria-label={t(playing ? "carouselPause" : "carouselPlay")} onClick={onToggle} type="button">
        {playing ? <Pause aria-hidden="true" size={15} /> : <Play aria-hidden="true" size={15} />}
      </button>
    </div>
  );
}

export function ScrollCarousel({ label, itemCount, children, trackClassName, className = "", controls = true, autoRotate = true }: {
  label: string;
  itemCount: number;
  children: ReactNode;
  trackClassName: string;
  className?: string;
  controls?: boolean;
  autoRotate?: boolean;
}) {
  const trackId = useId();
  const drag = useHorizontalDrag();
  const trackRef = useRef<HTMLDivElement>(null);
  const [hasOverflow, setHasOverflow] = useState(false);
  const rotation = useCarouselRotation(autoRotate && hasOverflow, () => scroll(1));

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const update = () => setHasOverflow(track.scrollWidth > track.clientWidth + 2);
    const observer = new ResizeObserver(update);
    observer.observe(track);
    for (const item of track.children) observer.observe(item);
    return () => observer.disconnect();
  }, [itemCount]);

  function scroll(direction: -1 | 1) {
    const track = trackRef.current;
    if (!track) return;
    const maximum = track.scrollWidth - track.clientWidth;
    if (maximum < 2) return;
    const current = track.scrollLeft;
    const scrollPadding = Number.parseFloat(getComputedStyle(track).scrollPaddingLeft) || 0;
    const origin = track.getBoundingClientRect().left + track.clientLeft + scrollPadding;
    const stops = [...track.children].map((item) => item.getBoundingClientRect().left - origin + current);
    const next = direction === 1
      ? (current >= maximum - 2 ? 0 : stops.find((stop) => stop > current + 2) ?? maximum)
      : (current < 2 ? maximum : stops.reverse().find((stop) => stop < current - 2) ?? 0);
    track.scrollTo({
      left: next,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }

  return (
    <section aria-label={label} className={className} ref={rotation.ref} {...rotation.events}>
      <div className={trackClassName} id={trackId} ref={trackRef} {...drag}>{children}</div>
      {controls && hasOverflow ? (
        <CarouselControls trackId={trackId} playing={rotation.playing} onMove={scroll} onToggle={rotation.toggle} />
      ) : null}
    </section>
  );
}
