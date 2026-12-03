import { useEffectEvent, useLayoutEffect, type RefObject } from "react";

const tabbableSelector =
  "a[href], button, input:not([type=hidden]), select, textarea, iframe, [tabindex], [contenteditable=true]";

function getTabStops(dialog: HTMLElement) {
  const candidates = Array.from(
    dialog.querySelectorAll<HTMLElement>(tabbableSelector),
  ).filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(":disabled, [data-modal-focus-guard]") &&
      !element.closest("[inert], [hidden]") &&
      (element.checkVisibility?.({ visibilityProperty: true }) ?? true),
  );

  return candidates.filter((element) => {
    if (
      !(element instanceof HTMLInputElement) ||
      element.type !== "radio" ||
      !element.name
    )
      return true;

    const group = candidates.filter(
      (candidate): candidate is HTMLInputElement =>
        candidate instanceof HTMLInputElement &&
        candidate.type === "radio" &&
        candidate.name === element.name &&
        candidate.form === element.form,
    );
    return element === (group.find((radio) => radio.checked) ?? group[0]);
  });
}

export function useModalFocus(
  open: boolean,
  dialogRef: RefObject<HTMLElement | null>,
  triggerRef: RefObject<HTMLElement | null> | undefined,
  onClose: () => void,
  fallbackRef?: RefObject<HTMLElement | null>,
) {
  const close = useEffectEvent(onClose);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;

    const trigger =
      triggerRef?.current ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    const fallback = fallbackRef?.current;
    const previousOverflow = document.body.style.overflow;
    const background: Element[] = [];

    for (
      let element: Element = dialog;
      element.parentElement && element !== document.body;
      element = element.parentElement
    ) {
      for (const sibling of element.parentElement.children) {
        if (sibling !== element && !sibling.hasAttribute("inert")) {
          sibling.setAttribute("inert", "");
          background.push(sibling);
        }
      }
    }
    document.body.style.overflow = "hidden";
    dialog.focus({ preventScroll: true });

    function handleKey(event: KeyboardEvent) {
      if (event.defaultPrevented) return;

      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== "Tab" || !dialog) return;

      const stops = getTabStops(dialog);
      const first = stops[0];
      const last = stops.at(-1);
      const active = document.activeElement;
      const outside =
        !dialog.contains(active) || !active?.matches(tabbableSelector);

      if (
        !first ||
        outside ||
        (event.shiftKey
          ? active === first || active === dialog
          : active === last)
      ) {
        event.preventDefault();
        ((event.shiftKey ? last : first) ?? dialog).focus();
      }
    }

    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = previousOverflow;
      background.forEach((element) => element.removeAttribute("inert"));
      if (trigger?.isConnected) {
        trigger.focus({ preventScroll: true });
      } else {
        fallback?.focus({ preventScroll: true });
      }
    };
  }, [dialogRef, fallbackRef, open, triggerRef]);
}
