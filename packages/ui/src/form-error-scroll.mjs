/**
 * Scroll after a user's submit attempt, not simply whenever an alert appears.
 * Custom actions can use data-form-error-trigger; for multiple independent
 * forms in one dialog, give each its own data-form-error-scope.
 */
const SCOPE = "[data-form-error-scope]";
const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"]';
const ERROR = '[data-form-error], [role="alert"], [aria-invalid="true"]';
const CONTROL = "input, select, textarea, [contenteditable], [role=combobox]";
const EXPLICIT = "[data-form-error-trigger]";
const ACTION = `${EXPLICIT}, button, input[type=submit], input[type=image]`;
const EXCLUDED = "[hidden], [inert], [aria-hidden=true]";
const WAIT_MS = 20_000;

function scoped(element) {
  return element.closest(SCOPE) || element.form || element.closest("form") || element.closest(DIALOG);
}

function visible(element) {
  return element?.isConnected && !element.closest(EXCLUDED) && element.getClientRects().length > 0;
}

function errorCandidates(scope) {
  return [...scope.querySelectorAll(ERROR)].filter(
    (node) => visible(node) && (scoped(node) ?? scope) === scope,
  );
}

function signature(node) {
  return (node.getAttribute("aria-invalid") || "") + "\x1f" +
    (node.textContent || "").trim().slice(0, 400);
}

function describedError(node, scope) {
  if (!node?.matches(CONTROL)) return node;
  const ids = [node.getAttribute("aria-errormessage"), node.getAttribute("aria-describedby")]
    .filter(Boolean).join(" ").split(/\s+/);
  for (const id of ids) {
    const message = node.ownerDocument.getElementById(id);
    if (visible(message) && scope.contains(message) && message.matches(ERROR)) return message;
  }
  return node;
}

function innerViewport(node) {
  const win = node.ownerDocument.defaultView;
  const v = win.visualViewport;
  // A small safe margin also avoids obscuring a focus target behind docked
  // headers and footers. An oversized target needs only its top exposed.
  const margin = Math.min(70, (v?.height ?? win.innerHeight) * 0.12);
  let top = (v?.offsetTop ?? 0) + margin;
  let bottom = (v?.offsetTop ?? 0) + (v?.height ?? win.innerHeight) - margin;
  for (let ancestor = node.parentElement; ancestor && ancestor !== node.ownerDocument.body; ancestor = ancestor.parentElement) {
    const { overflowY } = win.getComputedStyle(ancestor);
    if (!/^(auto|scroll|overlay|clip|hidden)$/.test(overflowY)) continue;
    const r = ancestor.getBoundingClientRect();
    top = Math.max(top, r.top + 6);
    bottom = Math.min(bottom, r.bottom - 6);
  }
  return { top, bottom };
}

function show(node) {
  const { top, bottom } = innerViewport(node);
  const r = node.getBoundingClientRect();
  if (r.top < top || r.top + Math.min(r.height, 48) > bottom) {
    // Center in BOTH a nested modal and the page, without animated jumps or
    // resetting scroll on unrelated panes.
    try {
      node.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    } catch {
      // Older embedded WebViews may accept only auto/smooth.
      node.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" });
    }
  }
  if (!node.matches(CONTROL) && typeof node.focus === "function") {
    const temporary = !node.hasAttribute("tabindex") && node.tabIndex < 0;
    if (temporary) {
      node.setAttribute("tabindex", "-1");
      node.addEventListener("blur", () => node.removeAttribute("tabindex"), { once: true });
    }
    node.focus({ preventScroll: true });
  }
}

export function installFormErrorScroll(doc = globalThis.document) {
  const win = doc?.defaultView;
  if (!win) return () => {};
  let attempt = null;
  let lastError = null;
  let actionEpoch = 0;

  function clear() {
    if (!attempt) return;
    if (attempt.frame !== null) win.cancelAnimationFrame(attempt.frame);
    win.clearTimeout(attempt.deadline);
    attempt.observer?.disconnect();
    attempt = null;
  }

  function reveal(state) {
    state.frame = null;
    if (state !== attempt || !state.scope.isConnected) return clear();
    const fresh = errorCandidates(state.scope).find(
      (node) => !state.existing.has(node) || state.existing.get(node) !== signature(node),
    );
    const repeated = lastError?.scope === state.scope && lastError.epoch === actionEpoch
      && visible(lastError.node) && (lastError.node.matches(ERROR) || state.invalid === lastError.node)
      ? lastError.node : null;
    const target = visible(state.invalid) ? state.invalid : describedError(fresh || repeated, state.scope);
    if (!visible(target)) return;
    lastError = { node: target, scope: state.scope, epoch: actionEpoch };
    clear();
    show(target);
  }

  function schedule(state) {
    if (state.frame !== null || state !== attempt) return;
    // Wait for React and the browser to commit the validation state and layout.
    state.frame = win.requestAnimationFrame(() => {
      if (state !== attempt) return;
      state.frame = win.requestAnimationFrame(() => reveal(state));
    });
  }

  function arm(scope) {
    if (!scope?.isConnected) return null;
    if (attempt?.scope === scope && !attempt.invalid) return attempt;
    clear();
    const state = {
      scope, invalid: null, frame: null, deadline: null, observer: null,
      existing: new Map(errorCandidates(scope).map((node) => [node, signature(node)])),
    };
    attempt = state;
    // Never observe the full document for the entire time a page is open.
    state.observer = new win.MutationObserver(() => schedule(state));
    state.observer.observe(scope, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ["aria-invalid", "aria-hidden", "hidden", "role", "data-form-error", "class", "style"],
    });
    state.deadline = win.setTimeout(() => { if (attempt === state) clear(); }, WAIT_MS);
    schedule(state);
    return state;
  }

  function clicked(e) {
    const trigger = e.target?.closest?.(ACTION);
    if (!trigger || trigger.disabled || trigger.getAttribute("aria-disabled") === "true") return;
    if (trigger.matches(EXPLICIT)) {
      const scopeId = trigger.getAttribute("data-form-error-trigger");
      const portalScope = scopeId ? doc.getElementById(scopeId) : null;
      arm(portalScope?.matches(SCOPE) ? portalScope : scoped(trigger));
    } else if ((trigger.type === "submit" || trigger.type === "image") && trigger.form) {
      arm(scoped(trigger));
    }
  }

  function submitted(e) { arm(scoped(e.submitter || e.target) || e.target); }
  function key(e) {
    // Implicit submit in an input can dispatch invalid without a click or a
    // submit event. Do not infer that Enter in a textarea submits anything.
    if (e.key === "Enter" && !e.isComposing && !e.repeat && e.target?.matches?.("input:not([type=button]):not([type=checkbox]):not([type=radio])")
        && e.target.form) arm(scoped(e.target));
  }

  function invalid(e) {
    const scope = scoped(e.target);
    // Do not scroll when a validation library simply calls checkValidity while
    // the user is editing. Native invalid from an armed submit is handled.
    if (!scope || attempt?.scope !== scope) return;
    attempt.invalid ??= e.target;
    schedule(attempt);
  }

  function edit(e) {
    if (e.target?.matches?.(CONTROL)) {
      actionEpoch++;
      // An in-flight error from an older form should not pull the user away
      // from another form they are already editing.
      if (attempt && !attempt.scope.contains(e.target)) clear();
    }
  }

  const listeners = [
    ["click", clicked], ["submit", submitted], ["keydown", key], ["invalid", invalid],
    ["input", edit], ["change", edit],
  ];
  for (const [event, handler] of listeners) doc.addEventListener(event, handler, true);
  return () => {
    clear();
    lastError = null;
    for (const [event, handler] of listeners) doc.removeEventListener(event, handler, true);
  };
}
