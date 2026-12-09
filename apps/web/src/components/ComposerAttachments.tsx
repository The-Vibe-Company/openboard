import type { CSSProperties } from "react";
import { XIcon } from "../ui/index.ts";
import { type ComposerAttachment, uploadPercent } from "./composer-uploads.ts";

export function ComposerAttachments(p: { files: readonly ComposerAttachment[]; onRemove: (key: string) => void }) {
  if (p.files.length === 0) return null;
  return (
    <ul className="composer-attachments" aria-label="Pending attachments">
      {p.files.map((file) => {
        const pct = file.uploading ? uploadPercent(file.loaded, file.total) : undefined;
        return (
          <li
            key={file.key}
            className="composer-attachment-chip"
            data-uploading={file.uploading ? "true" : undefined}
            data-progress={pct !== undefined ? String(pct) : undefined}
            style={pct !== undefined ? ({ "--upload-progress": `${pct}%` } as CSSProperties) : undefined}
          >
            <span>{file.name}</span>
            {pct !== undefined && (
              <progress className="sr-only" aria-label={`Uploading ${file.name}`} max={100} value={pct} />
            )}
            <button
              type="button"
              aria-label={file.uploading ? `Cancel upload ${file.name}` : `Remove ${file.name}`}
              onClick={() => p.onRemove(file.key)}
            >
              <XIcon width={12} height={12} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
