import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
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
import { msg } from "gt-i18n";
import { useState } from "react";

import { m } from "../i18n/messages.ts";
import { confirm, showAlert } from "../ui/uikit.ts";
import { appAtomRegistry } from "./registry.ts";
import { serverEnvironment, useEnvironmentScope } from "./server.ts";
import { environmentThreadShells } from "./threads.ts";
import { vcsEnvironment } from "./vcs.ts";

const isSpotlightError = Schema.is(SpotlightError);

const environmentSpotlightAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): SpotlightState | null => {
    if (get(serverEnvironment.configValueAtom(environmentId)) === null) return null;
    const result = get(vcsEnvironment.spotlight({ environmentId, input: {} }));
    return AsyncResult.getOrElse(result, () => null);
  }).pipe(Atom.withLabel(`nitro:spotlight:${environmentId}`)),
);

const NO_SPOTLIGHT = Atom.make<SpotlightState | null>(null).pipe(
  Atom.withLabel("nitro:spotlight:none"),
);

/** apps/mobile's useThreadSpotlight: the thread's Spotlight and the toggle its row and key share. */
export function useThreadSpotlight(
  checkout: {
    readonly environmentId: EnvironmentId;
    readonly workspaceRoot: string | null;
    readonly worktreePath: string | null;
  } | null,
) {
  const state = useAtomValue(
    checkout ? environmentSpotlightAtom(checkout.environmentId) : NO_SPOTLIGHT,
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
  const [pending, setPending] = useState(false);

  const toggle = async () => {
    const cwd = checkout?.worktreePath ?? null;
    if (!checkout || cwd === null || status.kind === "unavailable" || pending || !canToggle) {
      return;
    }
    if (status.kind === "elsewhere") {
      const other = holderTitle ?? m(msg("another session"));
      const confirmed = await confirm({
        title: m(msg("Move Spotlight to this session?")),
        message: m(
          msg`Spotlight is on in “${{ other }}”. Moving it puts this session's files in the main checkout and turns Spotlight off there.`,
        ),
        confirmText: m(msg("Move Spotlight")),
      });
      if (!confirmed) return;
    }
    setPending(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      vcsEnvironment.setSpotlight,
      {
        environmentId: checkout.environmentId,
        input: { cwd, enabled: status.kind !== "on", replace: status.kind === "elsewhere" },
      },
      { reportFailure: false },
    );
    setPending(false);
    if (AsyncResult.isSuccess(result) || Cause.hasInterruptsOnly(result.cause)) return;
    const error = Cause.squash(result.cause);
    void showAlert(
      status.kind === "on"
        ? m(msg("Could not turn Spotlight off"))
        : m(msg("Could not turn on Spotlight")),
      isSpotlightError(error) ? error.detail : m(msg("Try again in a moment.")),
    );
  };

  return { status, holderTitle, pending, canToggle, toggle };
}
