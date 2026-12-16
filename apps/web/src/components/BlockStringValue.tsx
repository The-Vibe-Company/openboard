import { type ReactNode, useId, useMemo, useState } from "react";
import { renderMarkdown } from "../markdown.ts";
import { escapeStringDisplay, isLongMarkdown, looksLikeMarkdown } from "./json-value.ts";

type StringMode = "text" | "markdown" | "escaped";

export function BlockStringValue({ value, label, copy }: { value: string; label: string; copy?: ReactNode }) {
  const canMarkdown = useMemo(() => looksLikeMarkdown(value), [value]);
  const clampable = useMemo(() => canMarkdown && isLongMarkdown(value), [canMarkdown, value]);
  const [mode, setMode] = useState<StringMode>("text");
  const [expanded, setExpanded] = useState(false);
  const bodyId = useId();
  const activeMode: StringMode = mode === "markdown" && !canMarkdown ? "text" : mode;
  const markdown = useMemo(() => (activeMode === "markdown" ? renderMarkdown(value) : null), [activeMode, value]);
  const clamped = activeMode === "markdown" && clampable && !expanded;
  const modes: readonly { id: StringMode; label: string }[] = canMarkdown
    ? [
        { id: "text", label: "Text" },
        { id: "markdown", label: "Markdown" },
        { id: "escaped", label: "Escaped" },
      ]
    : [
        { id: "text", label: "Text" },
        { id: "escaped", label: "Escaped" },
      ];

  return (
    <div className="jv-str-box" data-mode={activeMode}>
      <div className="jv-str-head">
        <fieldset className="jv-str-modes" aria-label={`${label} display mode`}>
          {modes.map((item) => (
            <button
              key={item.id}
              type="button"
              className="block-btn jv-mode-btn"
              aria-pressed={activeMode === item.id}
              onClick={() => setMode(item.id)}
            >
              {item.label}
            </button>
          ))}
        </fieldset>
        {copy}
      </div>
      {activeMode === "markdown" ? (
        <>
          <div id={bodyId} className={clamped ? "jv-md-body jv-md-clamped" : "jv-md-body"}>
            {markdown}
          </div>
          {clampable && (
            <div className="jv-md-foot">
              <button
                type="button"
                className="block-btn jv-md-toggle"
                aria-expanded={expanded}
                aria-controls={bodyId}
                onClick={() => setExpanded((prev) => !prev)}
              >
                {expanded ? "Show less" : "Show more"}
              </button>
            </div>
          )}
        </>
      ) : activeMode === "escaped" ? (
        <div className="jv-str-text jv-str-escaped block-mono">{escapeStringDisplay(value)}</div>
      ) : (
        <div className="jv-str-text">{value}</div>
      )}
    </div>
  );
}
