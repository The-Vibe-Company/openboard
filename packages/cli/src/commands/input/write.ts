import { Buffer } from "node:buffer";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { completeTask, MESSAGE_TEXT_MAX } from "@openboard/contract";
import { Misuse } from "../index.ts";

export const writeUsage = "[<text>|-] [--file <path|->] [--schema <name@v>]";
export const writeOptions = {
  file: "Read text from a file, or use - to read stdin.",
  schema: "Wrap JSON text in a block for this schema version.",
} as const;

const messageMaxBytes = 64 * 1024;
const taskNoteMaxBytes = 8 * 1024;
const taskNoteMaxChars = completeTask.input.body.properties.result.maxLength ?? 1000;
const writeRecovery = "Use --attach <file> (up to 4 MB) in a post or reply, or split the text into replies";
const taskNoteRecovery = "Post longer details as a reply to the task";

function readBounded(fd: number, maxBytes: number, tooLarge: Misuse): string {
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const chunk = Buffer.alloc(Math.min(64 * 1024, maxBytes - total + 1));
    let filled = 0;
    while (filled < chunk.length) {
      const count = readSync(fd, chunk, filled, chunk.length - filled, null);
      if (count === 0) {
        chunks.push(chunk.subarray(0, filled));
        return Buffer.concat(chunks, total).toString("utf8");
      }
      filled += count;
      total += count;
      if (total > maxBytes) throw tooLarge;
    }
    chunks.push(chunk);
  }
}

export function readText(
  path: string,
  readStdin: (() => string) | undefined,
  maxBytes: number,
  sizeHint?: string,
): string {
  const source = path === "-" ? "stdin" : "the text file";
  const tooLarge = new Misuse(`${source} exceeds the ${maxBytes}-byte limit${sizeHint ? `. ${sizeHint}` : ""}`);
  try {
    if (path === "-") {
      if (!readStdin) return readBounded(0, maxBytes, tooLarge);
      const text = readStdin();
      if (Buffer.byteLength(text, "utf8") > maxBytes) throw tooLarge;
      return text;
    }
    const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile()) throw new Misuse("the text file must be a regular file");
      if (stat.size > maxBytes) throw tooLarge;
      return readBounded(fd, maxBytes, tooLarge);
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    if (error instanceof Misuse) throw error;
    throw new Misuse(path === "-" ? "could not read text from stdin" : "could not read the text file");
  }
}

export function writeText(
  text: string | undefined,
  file: string | undefined,
  schema: string | undefined,
  readStdin?: () => string,
): string | undefined {
  if (text !== undefined && file !== undefined) throw new Misuse("supply text or --file");
  const source = file ?? (text === "-" ? "-" : undefined);
  const body = source === undefined ? text : readText(source, readStdin, messageMaxBytes, writeRecovery);
  const written = schema === undefined ? body : schemaBlock(body, schema);
  if (written !== undefined && written.length > MESSAGE_TEXT_MAX) {
    throw new Misuse(
      `text is ${written.length} characters. The limit is ${MESSAGE_TEXT_MAX} characters. ${writeRecovery}`,
    );
  }
  return written;
}

/** Read a task result or reason, reading bounded stdin when `-` is given and enforcing length limits. */
export function readTaskNote(
  value: string | undefined,
  field: "result" | "reason",
  readStdin?: () => string,
  maxChars = taskNoteMaxChars,
): string | undefined {
  if (value === undefined) return undefined;
  const note =
    value === "-" ? readText("-", readStdin, taskNoteMaxBytes, taskNoteRecovery).replace(/\r?\n$/, "") : value;
  if (!note.trim()) throw new Misuse(`${field} must not be empty`);
  if ([...note].length > maxChars) {
    throw new Misuse(`${field} must be at most ${maxChars} characters. ${taskNoteRecovery}`);
  }
  return note;
}

function schemaBlock(body: string | undefined, schema: string): string {
  if (!/^[a-z][a-z0-9._-]{0,79}@[1-9][0-9]{0,4}$/u.test(schema) || /\s/u.test(schema)) {
    throw new Misuse("--schema takes a name and version like sandbox@1");
  }
  if (body === undefined) throw new Misuse("--schema requires JSON text");
  try {
    JSON.parse(body);
  } catch {
    throw new Misuse("--schema requires valid JSON text");
  }
  return [`\`\`\`json#${schema}`, body.trim(), "```"].join("\n");
}
