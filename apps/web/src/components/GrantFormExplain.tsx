import { useMutation } from "@tanstack/react-query";
import type { Client } from "@the-vibe-company/openboard";
import { useState } from "react";
import { Button, Card, Field, Input } from "../ui/index.ts";
import { GrantError } from "./GrantForm.tsx";
import { explainInput, GrantPrincipalFields } from "./GrantFormPrincipal.tsx";

type Explanation = Awaited<ReturnType<Client["explainGrants"]>>;

function ExplanationDetails({ result }: { result: Explanation }) {
  return (
    <dl aria-label="Access explanation" aria-live="polite">
      <dt>Effective permissions</dt>
      <dd>{result.can.join(", ") || "None"}</dd>
      <dt>Winning pattern</dt>
      <dd>{result.pattern ?? "None"}</dd>
      <dt>Principal level</dt>
      <dd>{result.level ?? "None"}</dd>
      {result.grants.length > 0 && (
        <>
          <dt>Deciding grants</dt>
          <dd>{result.grants.map(({ id }) => id).join(", ")}</dd>
        </>
      )}
      {result.over.length > 0 && (
        <>
          <dt>Overridden patterns</dt>
          <dd>{result.over.join(", ")}</dd>
        </>
      )}
      {result.capped && (
        <>
          <dt>Permission cap</dt>
          <dd>{result.capped}</dd>
        </>
      )}
    </dl>
  );
}

export function GrantExplain({ client, canInspectOthers }: { client: Client; canInspectOthers: boolean }) {
  const [kind, setKind] = useState("self");
  const explain = useMutation({
    mutationFn: (fields: FormData) => client.explainGrants(explainInput(kind, fields)),
  });
  return (
    <details>
      <summary>Explain access</summary>
      <form
        onChange={() => explain.reset()}
        onSubmit={(event) => {
          event.preventDefault();
          if (!explain.isPending) explain.mutate(new FormData(event.currentTarget));
        }}
      >
        <Card className="grant-form">
          <fieldset disabled={explain.isPending}>
            <Field label="Channel">
              {(field) => <Input {...field} name="channel" placeholder="deploys/production" required />}
            </Field>
            <GrantPrincipalFields kind={kind} onKind={setKind} explain selfOnly={!canInspectOthers} />
            <Button type="submit" pending={explain.isPending}>
              Explain
            </Button>
          </fieldset>
          {explain.isError && <GrantError error={explain.error} />}
          {explain.data && <ExplanationDetails result={explain.data} />}
        </Card>
      </form>
    </details>
  );
}
