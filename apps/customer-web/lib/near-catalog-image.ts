type ObserverCallback = () => void;
const waiting = new WeakMap<Element, ObserverCallback>();
let observer: IntersectionObserver | undefined;

export function whenCatalogImageIsNear(element: Element, ready: ObserverCallback) {
  if (typeof IntersectionObserver !== "function") {
    ready();
    return () => {};
  }

  observer ??= new IntersectionObserver((entries, instance) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const callback = waiting.get(entry.target);
      waiting.delete(entry.target);
      instance.unobserve(entry.target);
      callback?.();
    }
  }, { rootMargin: "280px 0px" });

  waiting.set(element, ready);
  observer.observe(element);
  return () => {
    waiting.delete(element);
    observer?.unobserve(element);
  };
}
