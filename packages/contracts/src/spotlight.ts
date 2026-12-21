import * as Schema from "effect/Schema";

import { NonBlankString } from "./baseSchemas.ts";

/** One repository whose main checkout shows a worktree's files. */
export const SpotlightEntry = Schema.Struct({
  /** The main checkout, as Git reports it. */
  repositoryRoot: NonBlankString,
  /** The worktree whose files the main checkout shows, as the thread records it. */
  worktreePath: NonBlankString,
});
export type SpotlightEntry = typeof SpotlightEntry.Type;

export const SpotlightState = Schema.Struct({
  spotlights: Schema.Array(SpotlightEntry),
});
export type SpotlightState = typeof SpotlightState.Type;

export const SpotlightSetInput = Schema.Struct({
  /** The worktree to turn Spotlight on or off for. */
  cwd: NonBlankString,
  enabled: Schema.Boolean,
  /** Take Spotlight from another worktree of the same repository. */
  replace: Schema.optional(Schema.Boolean),
});
export type SpotlightSetInput = typeof SpotlightSetInput.Type;

export const SpotlightErrorReason = Schema.Literals([
  "not-a-worktree",
  "held-elsewhere",
  "operation-in-progress",
  "checkout-busy",
  "git-failed",
]);
export type SpotlightErrorReason = typeof SpotlightErrorReason.Type;

export class SpotlightError extends Schema.TaggedError<SpotlightError>()("SpotlightError", {
  reason: SpotlightErrorReason,
  detail: Schema.String,
  /** With "held-elsewhere": the worktree that has Spotlight now. */
  heldBy: Schema.optional(Schema.String),
}) {
  override get message(): string {
    return this.detail;
  }
}
