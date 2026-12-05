import { agentConfigPath, boardAddress, connectionSecret, isAgentToken, storeAgentClaim } from "../config.ts";
import { Misuse, type StandaloneContext } from "./index.ts";

function parse(ctx: StandaloneContext) {
  let address: string | undefined;
  let secretFile: string | undefined;
  for (let index = 0; index < ctx.args.length; index++) {
    const word = ctx.args[index];
    if (index < ctx.optionsEnd && word?.startsWith("-")) {
      if (word !== "--secret-file" || secretFile !== undefined) throw new Misuse("unexpected connect option");
      secretFile = ctx.args[++index];
      if (!secretFile || secretFile.startsWith("--") || index >= ctx.optionsEnd) {
        throw new Misuse("--secret-file takes one path");
      }
    } else {
      if (address !== undefined) throw new Misuse("connect takes one board URL");
      address = word;
    }
  }
  const url = boardAddress(address);
  if (!url)
    throw new Misuse(
      "connect requires a board URL using HTTPS or loopback HTTP, without credentials, query, or fragment",
    );
  if (!ctx.profile) throw new Misuse("connect requires --as <name>");
  return { url, profile: ctx.profile, secretFile };
}

function hasSecret(field: unknown, secret: string): boolean {
  if (typeof field === "string") return field.includes(secret);
  if (field === null || typeof field !== "object") return false;
  return Object.entries(field).some(([key, value]) => key.includes(secret) || hasSecret(value, secret));
}

export const connectCommand = {
  async run(ctx: StandaloneContext) {
    const { url, profile, secretFile } = parse(ctx);
    const path = agentConfigPath(ctx.env);
    if (!path) throw new Misuse("HOME is required to store the agent credential");
    const secret = connectionSecret(ctx.env, secretFile, ctx.options.readStdin);
    const send = ctx.options.fetch ?? ((request: Request) => fetch(request));
    const { BoardError, createClient } = await import("@the-vibe-company/openboard");
    const client = createClient({
      url,
      token: secret,
      fetch: (request) => send(new Request(request, { redirect: "error" })),
    });
    await storeAgentClaim(path, { boardUrl: url, profile }, async () => {
      const claim = await client.claimConnection({ profile }).catch((error: unknown) => {
        if (error instanceof TypeError)
          throw new BoardError("remote_error", "the board returned an invalid claim response");
        if (!(error instanceof BoardError)) throw error;
        // Check structured retries as well as text, including the keys of any call input.
        const [first, second] = error.next?.filter((step) => !hasSecret(step, secret)) ?? [];
        const safeError = new BoardError(
          error.code.includes(secret) ? "remote_error" : error.code,
          hasSecret(error.message, secret) ? "the board refused the claim" : error.message,
          {
            hint: hasSecret(error.hint, secret) ? undefined : error.hint,
            next: first === undefined ? undefined : second === undefined ? [first] : [first, second],
          },
        );
        throw Object.assign(safeError, { status: error.status });
      });
      if (!isAgentToken(claim?.token) || claim.token === secret) {
        throw new BoardError("remote_error", "the board did not return an agent token");
      }
      return claim.token;
    });
    ctx.output.out(ctx.json ? JSON.stringify({ boardUrl: url, profile }) : `connected as ${profile}`);
    return 0;
  },
};
