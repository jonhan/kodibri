import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { spotlightStatus } from "@t3tools/client-runtime/state/vcs";
import {
  AuthSourceControlWriteScope,
  type EnvironmentId,
  type ScopedThreadRef,
  SpotlightError,
  type SpotlightState,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { useState } from "react";

import { requestConfirmDialog } from "../confirmDialog";
import { toastManager } from "../components/ui/toast";
import { useEnvironmentScope } from "./session";
import { useProject, useThreadWorkspace } from "./entities";
import { environmentServerConfigsAtom } from "./server";
import { environmentThreadShells } from "./threads";
import { useAtomCommand } from "./use-atom-command";
import { vcsEnvironment } from "./vcs";

/** The environment's spotlights; null until its server answers. */
export const environmentSpotlightAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): SpotlightState | null => {
    if (!get(environmentServerConfigsAtom).has(environmentId)) return null;
    const result = get(vcsEnvironment.spotlight({ environmentId, input: {} }));
    return AsyncResult.getOrElse(result, () => null);
  }).pipe(Atom.withLabel(`web-spotlight:${environmentId}`)),
);

const isSpotlightError = Schema.is(SpotlightError);

const NO_SPOTLIGHT_ATOM = Atom.make<SpotlightState | null>(null).pipe(
  Atom.withLabel("web-spotlight:none"),
);

/** Spotlight for one thread, and the toggle its switch and shortcut share. */
export function useThreadSpotlight(threadRef: ScopedThreadRef | null) {
  const gt = useGT();
  const workspace = useThreadWorkspace(threadRef);
  const project = useProject(
    threadRef && workspace ? scopeProjectRef(threadRef.environmentId, workspace.projectId) : null,
  );
  const state = useAtomValue(
    threadRef ? environmentSpotlightAtom(threadRef.environmentId) : NO_SPOTLIGHT_ATOM,
  );
  const status = spotlightStatus(state, {
    workspaceRoot: project?.workspaceRoot ?? null,
    worktreePath: workspace?.worktreePath ?? null,
  });
  const holderWorktree = status.kind === "elsewhere" ? status.worktreePath : null;
  const holderTitle = useAtomValue(environmentThreadShells.quietThreadShellsAtom, (shells) =>
    holderWorktree === null
      ? null
      : (shells.find(
          (shell) =>
            shell.environmentId === threadRef?.environmentId &&
            shell.worktreePath === holderWorktree,
        )?.title ?? null),
  );
  const canWrite = useEnvironmentScope(
    threadRef?.environmentId ?? null,
    AuthSourceControlWriteScope,
  );
  const setSpotlight = useAtomCommand(vcsEnvironment.setSpotlight, { reportFailure: false });
  const [pending, setPending] = useState(false);

  const toggle = async () => {
    const cwd = workspace?.worktreePath ?? null;
    if (!threadRef || cwd === null || status.kind === "unavailable" || pending) return;
    if (status.kind === "elsewhere") {
      const other = holderTitle ?? gt`another session`;
      const confirmed = await requestConfirmDialog(
        gt`Move Spotlight to this session?\nSpotlight is on in “${{ other }}”. Moving it puts this session's files in the main checkout and turns Spotlight off there.`,
      );
      if (confirmed !== true) return;
    }
    setPending(true);
    const result = await setSpotlight({
      environmentId: threadRef.environmentId,
      input: { cwd, enabled: status.kind !== "on", replace: status.kind === "elsewhere" },
    });
    setPending(false);
    if (AsyncResult.isSuccess(result) || Cause.hasInterruptsOnly(result.cause)) return;
    const error = Cause.squash(result.cause);
    toastManager.add({
      type: "error",
      title:
        status.kind === "on" ? gt`Could not turn Spotlight off` : gt`Could not turn on Spotlight`,
      description: isSpotlightError(error) ? error.detail : gt`Try again in a moment.`,
    });
  };

  return { status, holderTitle, pending, canToggle: canWrite, toggle };
}
