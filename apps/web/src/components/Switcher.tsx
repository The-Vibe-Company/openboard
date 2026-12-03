import { useRouter } from "@tanstack/react-router";
import { type MouseEvent, type ReactNode, useEffect, useEffectEvent, useId, useRef } from "react";
import { Button } from "../ui/index.ts";
import "./Switcher.css";

export function closeSwitcher(event: MouseEvent<HTMLAnchorElement>) {
  event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
}

export function Switcher({
  label,
  trigger,
  children,
  alignEnd,
  onOpenChange,
}: {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  alignEnd?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const notifyOpen = useEffectEvent((open: boolean) => onOpenChange?.(open));
  useEffect(
    () =>
      router.subscribe("onResolved", ({ pathChanged }) => {
        if (pathChanged) panel.current?.hidePopover();
      }),
    [router],
  );
  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    const handleToggle = () => notifyOpen(element.matches(":popover-open"));
    element.addEventListener("toggle", handleToggle);
    return () => element.removeEventListener("toggle", handleToggle);
  }, []);
  return (
    <div className="shell-switcher" data-align-end={alignEnd}>
      <Button aria-label={label} popoverTarget={id} size="small" variant="tertiary">
        {trigger}
      </Button>
      <div id={id} ref={panel} className="switcher-panel" popover="auto">
        {children}
      </div>
    </div>
  );
}
