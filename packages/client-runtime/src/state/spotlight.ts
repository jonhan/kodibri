import type { SpotlightState } from "@t3tools/contracts";

export type SpotlightStatus =
  | { readonly kind: "unavailable" }
  | { readonly kind: "off" }
  | { readonly kind: "on" }
  | { readonly kind: "elsewhere"; readonly worktreePath: string };

/** Where Spotlight stands for a thread: only a worktree thread can hold its project's checkout. */
export function spotlightStatus(
  state: SpotlightState | null,
  checkout: { readonly workspaceRoot: string | null; readonly worktreePath: string | null },
): SpotlightStatus {
  if (checkout.worktreePath === null || checkout.worktreePath === checkout.workspaceRoot) {
    return { kind: "unavailable" };
  }
  const spotlights = state?.spotlights ?? [];
  if (spotlights.some((entry) => entry.worktreePath === checkout.worktreePath)) {
    return { kind: "on" };
  }
  const holder = spotlights.find((entry) => entry.repositoryRoot === checkout.workspaceRoot);
  return holder ? { kind: "elsewhere", worktreePath: holder.worktreePath } : { kind: "off" };
}

/** True when this worktree holds a spotlight, for markers on thread rows. */
export function isSpotlightHolder(state: SpotlightState | null, worktreePath: string | null) {
  return (
    worktreePath !== null &&
    (state?.spotlights ?? []).some((entry) => entry.worktreePath === worktreePath)
  );
}
