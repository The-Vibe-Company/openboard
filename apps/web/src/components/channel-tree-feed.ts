import { useEffect, useEffectEvent, useState } from "react";

export const filterKeys = ["text", "label", "from"] as const;
type FilterKey = (typeof filterKeys)[number];

export function validateFilters(search: Record<string, unknown>): Partial<Record<FilterKey, string>> {
  return {
    from: searchText(search.from),
    label: searchText(search.label),
    text: searchText(search.text)?.slice(0, 200),
  };
}

export function searchText(value: unknown) {
  if (value === undefined || (value !== null && typeof value === "object")) return undefined;
  return String(value).replaceAll("\0", "").trim() || undefined;
}

export function useFilterDraft(active?: string, onDebounce?: (value: string | undefined) => void) {
  const [draft, setDraft] = useState(active ?? "");
  const commit = useEffectEvent((value: string | undefined) => onDebounce?.(value));
  const shouldDebounce = onDebounce !== undefined;
  useEffect(() => setDraft((current) => (searchText(current) === active ? current : (active ?? ""))), [active]);
  useEffect(() => {
    const next = searchText(draft);
    if (!shouldDebounce || next === active) return;
    const timer = window.setTimeout(() => commit(next), 300);
    return () => window.clearTimeout(timer);
  }, [shouldDebounce, draft, active]);
  return [draft, setDraft] as const;
}
