import { readFileSync } from "node:fs";
import { Misuse } from "../index.ts";

export const writeUsage = "[<text>|-] [--file <path|->] [--schema <name@v>]";
export const writeOptions = {
  file: "Read text from a file, or use - to read stdin.",
  schema: "Wrap JSON text in a block for this schema version.",
} as const;

export function readText(path: string, readStdin?: () => string): string {
  try {
    return path === "-" && readStdin ? readStdin() : readFileSync(path === "-" ? 0 : path, "utf8");
  } catch {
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
  const body = source === undefined ? text : readText(source, readStdin);
  if (schema === undefined) return body;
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
