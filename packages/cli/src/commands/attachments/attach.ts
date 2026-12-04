import { constants, createWriteStream } from "node:fs";
import { type FileHandle, link, mkdtemp, open, rm } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import process from "node:process";
import { pipeline } from "node:stream/promises";
import { ATTACHMENT_BYTES, BoardError } from "@openboard/contract";
import { type Command, type CommandContext, Misuse } from "../index.ts";

const types: Readonly<Record<string, string>> = {
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".mp4": "video/mp4",
  ".png": "image/png",
  ".txt": "text/plain",
  ".webm": "video/webm",
  ".webp": "image/webp",
  ".zip": "application/zip",
};

async function withAttachment<T>(path: string, use: (file: FileHandle, size: number) => Promise<T>): Promise<T> {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      if (!stat.isFile()) throw new BoardError("invalid_request", `${path} is not a regular file`);
      if (!stat.size) throw new BoardError("invalid_request", `${path} is empty`);
      if (stat.size > ATTACHMENT_BYTES) {
        throw new BoardError("too_large", "attachments are at most 4 MB", {
          next: [{ kind: "run", argv: ["ob", "post", "--help"] }],
        });
      }
      return await use(file, stat.size);
    } finally {
      await file.close();
    }
  } catch (error) {
    if (error instanceof BoardError) throw error;
    throw new BoardError("invalid_request", error instanceof Error ? error.message : String(error));
  }
}

function fileBytes(path: string, expected: number) {
  return withAttachment(path, async (file, size) => {
    if (size !== expected) throw new BoardError("invalid_request", `${path} changed before it was read`);
    const data = new Uint8Array(size + 1);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== size) throw new BoardError("invalid_request", `${path} changed while it was being read`);
    return data.subarray(0, size);
  });
}

export async function uploadFiles(ctx: CommandContext, paths: readonly string[]) {
  if (paths.length > 10) throw new Misuse("a message carries at most 10 attachments");
  const files: { path: string; size: number }[] = [];
  for (const path of paths) {
    files.push({ path, size: await withAttachment(path, async (_, size) => size) });
  }
  const ids: string[] = [];
  for (const { path, size } of files) {
    const name = basename(path);
    const type = types[extname(name).toLowerCase()] ?? "application/octet-stream";
    const bytes = await fileBytes(path, size);
    const attachment = await ctx.client.upload(bytes, { name, type });
    ids.push(attachment.id);
  }
  return ids;
}

function downloadName(response: Response) {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get("content-disposition") ?? "")?.[1];
  if (!encoded) return "attachment";
  try {
    const name = decodeURIComponent(encoded);
    if (/[\\/:]/u.test(name)) throw new Misuse("unsafe attachment filename. Specify an output path");
    return name;
  } catch (error) {
    if (!(error instanceof URIError)) throw error;
    throw new Misuse("invalid attachment filename. Specify an output path");
  }
}

export const downloadCommand: Command = {
  async run(ctx) {
    const [id, path] = ctx.args;
    if (!id || ctx.args.length > 2) throw new Misuse("supply an attachment ID and optional output path");
    const response = await ctx.client.download(id);
    const stream = response.body;
    if (!stream) throw new BoardError("remote_error", "the board did not send attachment bytes");

    let directory: string | undefined;
    let target: string;
    try {
      target = path ?? downloadName(response);
      const name = target.split(/[\\/]/).at(-1);
      if (path !== "-" && (!name?.trim() || name.startsWith(".") || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(target))) {
        throw new Misuse("unsafe output filename. Choose a visible filename without control characters");
      }
      if (path === "-") {
        await pipeline(stream, process.stdout, { end: false });
        return 0;
      }
      directory = await mkdtemp(join(dirname(target), ".ob-download-"));
      const temporary = join(directory, "blob");
      await pipeline(stream, createWriteStream(temporary, { mode: 0o600 }));
      await link(temporary, target);
    } catch (error) {
      if (!stream.locked) await stream.cancel().catch(() => undefined);
      if (error instanceof Misuse) throw error;
      throw new BoardError("invalid_request", error instanceof Error ? error.message : String(error));
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true });
    }
    ctx.output.out(ctx.json ? JSON.stringify({ path: target }) : target);
    return 0;
  },
};
