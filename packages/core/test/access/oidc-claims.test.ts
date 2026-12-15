import { expect, test } from "bun:test";
import type { GrantView } from "@openboard/contract";
import { explainSubject, grantMatchingClaims, matchesOidcClaims, type OidcPrincipal } from "../../src/index.ts";

test("OIDC grants require every claim, with alternatives within each claim", () => {
  const issuer = "https://issuer.example";
  const grant = {
    kind: "oidc" as const,
    issuer,
    claims: { sub: ["project:acme/*", "admin"], project_id: ["41", "42"] },
  };
  const token: OidcPrincipal = { kind: "oidc", issuer, claims: { sub: "project:acme/api", project_id: 42 } };
  expect(matchesOidcClaims(grant, token)).toBe(true);
  expect(matchesOidcClaims(grant, { ...token, claims: { sub: "admin", project_id: "41" } })).toBe(true);
  expect(matchesOidcClaims(grant, { ...token, issuer: "https://other.example" })).toBe(false);
  for (const claims of [
    { sub: "project:acme-other/api", project_id: 42 },
    { sub: "ADMIN", project_id: 42 },
    { sub: "admin" },
    { sub: "admin", project_id: [42] },
    { sub: "admin", project_id: "43" },
  ])
    expect(matchesOidcClaims(grant, { ...token, claims })).toBe(false);
});

test("a custom-audience token matches only grants naming one of its audiences", () => {
  const issuer = "https://issuer.example";
  const plain = { kind: "oidc" as const, issuer, claims: { sub: "app-1" } };
  const named = { ...plain, audience: "api://board" };
  const boardToken: OidcPrincipal = { kind: "oidc", issuer, claims: { sub: "app-1" } };
  expect(matchesOidcClaims(plain, boardToken)).toBe(true);
  expect(matchesOidcClaims(named, boardToken)).toBe(true);
  const custom: OidcPrincipal = { ...boardToken, audiences: ["api://audit", "api://board"] };
  expect(matchesOidcClaims(named, custom)).toBe(true);
  expect(matchesOidcClaims(plain, custom)).toBe(false);
  expect(matchesOidcClaims(named, { ...custom, audiences: ["api://audit"] })).toBe(false);
  expect(matchesOidcClaims(named, { ...custom, issuer: "https://other.example" })).toBe(false);
});

test("stored OIDC workloads keep their audiences and only matching grants' claims", () => {
  const issuer = "https://issuer.example";
  const view = (principals: GrantView["principals"]) => ({
    id: "g1",
    principals,
    can: {},
    capped: false,
    by: null,
    at: null,
  });
  const claims = { sub: "app-1", tid: "t1", extra: "x" };
  const grants = [
    view([{ kind: "oidc", issuer, claims: { sub: "app-1", tid: "t1" }, audience: "api://board" }]),
    view([{ kind: "oidc", issuer, claims: { sub: "app-1", extra: "x" } }]),
  ];
  expect(grantMatchingClaims(grants, { kind: "oidc", issuer, claims, audiences: ["api://board"] })).toEqual({
    kind: "oidc",
    issuer,
    claims: { sub: "app-1", tid: "t1" },
    audiences: ["api://board"],
  });
  expect(grantMatchingClaims(grants, { kind: "oidc", issuer, claims })).toEqual({ kind: "oidc", issuer, claims });
});

test("explaining a custom-audience subject ignores grants without its audience", () => {
  const issuer = "https://issuer.example";
  const view = (id: string, audience: string | undefined, can: GrantView["can"]) => ({
    id,
    principals: [{ kind: "oidc" as const, issuer, claims: { sub: "app-1" }, ...(audience && { audience }) }],
    can,
    capped: false,
    by: null,
    at: null,
  });
  const views = [view("g1", undefined, { "ci/": ["post"] }), view("g2", "api://board", { "ci/": ["read"] })];
  const subject: OidcPrincipal = { kind: "oidc", issuer, claims: { sub: "app-1" } };
  expect(explainSubject("ci/x", views, subject).can).toEqual(["read", "post"]);
  const custom = explainSubject("ci/x", views, { ...subject, audiences: ["api://board"] });
  expect(custom.grants.map(({ id }) => id)).toEqual(["g2"]);
  expect(custom.can).toEqual(["read"]);
});
