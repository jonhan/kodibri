import { useAtomValue } from "@effect/atom-react";
import { spotlightStatus } from "@t3tools/client-runtime/state/vcs";
import {
  AuthSourceControlWriteScope,
  type EnvironmentId,
  SpotlightError,
  type SpotlightState,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../components/ui/Dialog";
import { serverEnvironment } from "./server";
import { useEnvironmentScope } from "./session";
import { environmentThreadShells } from "./threads";
import { useAtomCommand } from "./use-atom-command";
import { vcsEnvironment } from "./vcs";

const isSpotlightError = Schema.is(SpotlightError);

const environmentSpotlightAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): SpotlightState | null => {
    if (!get(serverEnvironment.configValueAtom(environmentId))) return null;
    const result = get(vcsEnvironment.spotlight({ environmentId, input: {} }));
    return AsyncResult.getOrElse(result, () => null);
  }).pipe(Atom.withLabel(`mobile-spotlight:${environmentId}`)),
);

const NO_SPOTLIGHT_ATOM = Atom.make<SpotlightState | null>(null).pipe(
  Atom.withLabel("mobile-spotlight:none"),
);

/** Spotlight for one thread's checkout, and the toggle its row and shortcut share. */
export function useThreadSpotlight(
  checkout: {
    readonly environmentId: EnvironmentId;
    readonly workspaceRoot: string | null;
    readonly worktreePath: string | null;
  } | null,
) {
  const gt = useGT();
  const state = useAtomValue(
    checkout ? environmentSpotlightAtom(checkout.environmentId) : NO_SPOTLIGHT_ATOM,
  );
  const status = spotlightStatus(state, {
    workspaceRoot: checkout?.workspaceRoot ?? null,
    worktreePath: checkout?.worktreePath ?? null,
  });
  const holderWorktree = status.kind === "elsewhere" ? status.worktreePath : null;
  const holderTitle = useAtomValue(environmentThreadShells.quietThreadShellsAtom, (shells) =>
    holderWorktree === null
      ? null
      : (shells.find(
          (shell) =>
            shell.environmentId === checkout?.environmentId &&
            shell.worktreePath === holderWorktree,
        )?.title ?? null),
  );
  const canToggle = useEnvironmentScope(
    checkout?.environmentId ?? null,
    AuthSourceControlWriteScope,
  );
  const setSpotlight = useAtomCommand(vcsEnvironment.setSpotlight, { reportFailure: false });
  const [pending, setPending] = useState(false);

  const run = async (replace: boolean) => {
    const cwd = checkout?.worktreePath ?? null;
    if (!checkout || cwd === null) return;
    setPending(true);
    const result = await setSpotlight({
      environmentId: checkout.environmentId,
      input: { cwd, enabled: status.kind !== "on", replace },
    });
    setPending(false);
    if (AsyncResult.isSuccess(result) || Cause.hasInterruptsOnly(result.cause)) return;
    const error = Cause.squash(result.cause);
    Dialog.alert(
      status.kind === "on" ? gt`Could not turn Spotlight off` : gt`Could not turn on Spotlight`,
      isSpotlightError(error) ? error.detail : gt`Try again in a moment.`,
    );
  };

  const toggle = () => {
    if (status.kind === "unavailable" || pending || !canToggle) return;
    if (status.kind !== "elsewhere") return void run(false);
    const other = holderTitle ?? gt`another session`;
    void Dialog.confirm({
      title: gt`Move Spotlight to this session?`,
      message: gt`Spotlight is on in “${{ other }}”. Moving it puts this session's files in the main checkout and turns Spotlight off there.`,
      confirmText: gt`Move Spotlight`,
      onConfirm: () => void run(true),
    });
  };

  return { status, holderTitle, pending, canToggle, toggle };
}
