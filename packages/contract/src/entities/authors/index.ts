import { type Static, Type } from "@sinclair/typebox";

/** Who wrote a message: the actor, the principal it acts for, and the profile, if any. */
export const Author = Type.Object({
  actor: Type.String(),
  principal: Type.String(),
  profile: Type.Union([Type.String(), Type.Null()]),
});
export type Author = Static<typeof Author>;
