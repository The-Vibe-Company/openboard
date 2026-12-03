import type { Fragment } from "../../sql.ts";

/** SQL's case-sensitive substring position on both engines. */
export const position: Fragment = { fragment: ({ name }) => (name === "sqlite" ? "instr" : "strpos") };

/** Match the bounded keys in 0066 before checking the exact reference. */
export function searchBucket(expression: string, delimiter: string, alternate = delimiter): Fragment {
  return {
    fragment(dialect) {
      const token = `replace(substr(${expression}, 1, 128), '${alternate}', '${delimiter}')`;
      return `substr(${token}, 1, ${position.fragment(dialect)}(${token} || '${delimiter}', '${delimiter}') - 1)`;
    },
  };
}

export function mentionedActorBucket(expression: string): Fragment {
  return searchBucket(`replace(${expression}, '@[', ']')`, "]", "+");
}

export const messageReactions: Fragment = {
  fragment: ({ name }) => (name === "sqlite" ? "m.view -> 'reactions'" : "m.view::jsonb ->> 'reactions'"),
};
