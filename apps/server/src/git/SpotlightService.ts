import {
  type GitCommandError,
  type SpotlightEntry,
  SpotlightError,
  type SpotlightSetInput,
  SpotlightState,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

/**
 * Each sync commits the worktree's unignored files to a dangling checkpoint and checks it out,
 * detached, in the main checkout, so ignored files there (`node_modules`, `.env`) survive. The
 * main checkout's branch and uncommitted changes wait under `refs/kodibri/spotlight/`.
 */

const SYNC_INTERVAL = Duration.seconds(2);
const SAVED_HEAD_REF = "refs/kodibri/spotlight/head";
const SAVED_BRANCH_REF = "refs/kodibri/spotlight/branch";
const SAVED_STASH_REF = "refs/kodibri/spotlight/stash";
const CHECKPOINT_IDENTITY = {
  GIT_AUTHOR_NAME: "Kodibri Spotlight",
  GIT_AUTHOR_EMAIL: "spotlight@kodibri.invalid",
  GIT_COMMITTER_NAME: "Kodibri Spotlight",
  GIT_COMMITTER_EMAIL: "spotlight@kodibri.invalid",
};
const OPERATION_MARKERS = ["MERGE_HEAD", "rebase-merge", "rebase-apply", "CHERRY_PICK_HEAD"];

const SpotlightFile = Schema.fromJsonString(SpotlightState);
const decodeSpotlightFile = Schema.decodeUnknownEffect(SpotlightFile);
const encodeSpotlightFile = Schema.encodeEffect(SpotlightFile);

export interface SpotlightSetOptions {
  /** Runs once the main checkout is known, before any of its files change. */
  readonly beforeCheckout?: (repositoryRoot: string) => Effect.Effect<void, GitCommandError>;
}

export class SpotlightService extends Context.Service<
  SpotlightService,
  {
    /** The current spotlights first, then every change. */
    readonly changes: Stream.Stream<SpotlightState>;
    readonly set: (
      input: SpotlightSetInput,
      options?: SpotlightSetOptions,
    ) => Effect.Effect<
      { readonly state: SpotlightState; readonly repositoryRoot: string | null },
      SpotlightError
    >;
  }
>()("t3/git/SpotlightService") {}

const gitFailed = (detail: string) => new SpotlightError({ reason: "git-failed", detail });

const make = Effect.gen(function* () {
  const driver = yield* GitVcsDriver.GitVcsDriver;
  const fs = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig.ServerConfig;
  const serviceScope = yield* Effect.scope;
  const path = yield* Path.Path;
  const statePath = path.join(config.stateDir, "spotlight.json");
  const state = yield* SubscriptionRef.make<SpotlightState>({ spotlights: [] });
  const lock = yield* Semaphore.make(1);
  const pollers = new Map<string, Fiber.Fiber<void>>();
  const lastTrees = new Map<string, string>();

  const git = (
    operation: string,
    cwd: string,
    args: ReadonlyArray<string>,
    options?: { readonly env?: NodeJS.ProcessEnv; readonly allowNonZeroExit?: boolean },
  ) =>
    driver
      .execute({
        operation: `Spotlight.${operation}`,
        cwd,
        args,
        ...(options?.env ? { env: options.env } : {}),
        ...(options?.allowNonZeroExit ? { allowNonZeroExit: true } : {}),
      })
      .pipe(Effect.mapError((error) => gitFailed(error.message)));

  const gitOutput = (
    operation: string,
    cwd: string,
    args: ReadonlyArray<string>,
    env?: NodeJS.ProcessEnv,
  ) =>
    git(operation, cwd, args, env ? { env } : undefined).pipe(Effect.map((r) => r.stdout.trim()));

  /** Empty when git exits non-zero, as `rev-parse --verify -q` does for a missing ref. */
  const gitProbe = (operation: string, cwd: string, args: ReadonlyArray<string>) =>
    git(operation, cwd, args, { allowNonZeroExit: true }).pipe(
      Effect.map((r) => (r.exitCode === 0 ? r.stdout.trim() : "")),
    );

  const exists = (path: string) => fs.exists(path).pipe(Effect.orElseSucceed(() => false));
  const realPath = (path: string) => fs.realPath(path).pipe(Effect.orElseSucceed(() => path));

  const persist = Effect.fn("Spotlight.persist")(
    function* (spotlights: ReadonlyArray<SpotlightEntry>) {
      yield* SubscriptionRef.set(state, { spotlights });
      const text = yield* encodeSpotlightFile({ spotlights });
      yield* fs.makeDirectory(config.stateDir, { recursive: true });
      yield* fs.writeFileString(statePath, text);
    },
    Effect.ignoreCause({ log: true }),
  );

  const resolveCheckouts = Effect.fn("Spotlight.resolveCheckouts")(function* (cwd: string) {
    const toplevel = yield* gitOutput("toplevel", cwd, ["rev-parse", "--show-toplevel"]);
    const list = yield* gitOutput("worktreeList", cwd, ["worktree", "list", "--porcelain"]);
    const [main] = list.split("\n\n");
    const mainPath = main?.match(/^worktree (.+)$/m)?.[1];
    if (mainPath === undefined || /^bare$/m.test(main ?? "")) {
      return yield* new SpotlightError({
        reason: "not-a-worktree",
        detail: "This repository has no main checkout to put in the spotlight.",
      });
    }
    return {
      repositoryRoot: yield* realPath(mainPath),
      worktreePath: yield* realPath(toplevel),
    };
  });

  const assertNoOperation = Effect.fn("Spotlight.assertNoOperation")(function* (cwd: string) {
    for (const marker of OPERATION_MARKERS) {
      const path = yield* gitOutput("gitPath", cwd, [
        "rev-parse",
        "--path-format=absolute",
        "--git-path",
        marker,
      ]);
      if (yield* exists(path)) {
        return yield* new SpotlightError({
          reason: "operation-in-progress",
          detail: `A merge, rebase or cherry-pick is in progress in ${cwd}. Finish or abort it first.`,
        });
      }
    }
  });

  /** Commits the worktree's current files without touching its index, then checks them out. */
  const sync = Effect.fn("Spotlight.sync")(function* (entry: SpotlightEntry) {
    const { worktreePath, repositoryRoot } = entry;
    const [indexPath, scratchIndex] = (yield* gitOutput("gitPaths", worktreePath, [
      "rev-parse",
      "--path-format=absolute",
      "--git-path",
      "index",
      "--git-path",
      "kodibri-spotlight-index",
    ])).split("\n");
    if (indexPath === undefined || scratchIndex === undefined) {
      return yield* gitFailed("Could not find the worktree's index.");
    }
    yield* fs.remove(scratchIndex, { force: true }).pipe(Effect.ignore);
    if (yield* exists(indexPath)) {
      yield* fs
        .copyFile(indexPath, scratchIndex)
        .pipe(Effect.mapError((e) => gitFailed(e.message)));
    }
    const env = { GIT_INDEX_FILE: scratchIndex };
    yield* gitOutput("stage", worktreePath, ["add", "-A"], env);
    const tree = yield* gitOutput("writeTree", worktreePath, ["write-tree"], env);
    if (lastTrees.get(repositoryRoot) === tree) return;
    const head = yield* gitProbe("head", worktreePath, ["rev-parse", "--verify", "-q", "HEAD"]);
    const commit = yield* gitOutput(
      "checkpoint",
      worktreePath,
      ["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", "Kodibri Spotlight checkpoint"],
      CHECKPOINT_IDENTITY,
    );
    yield* gitOutput("checkout", repositoryRoot, ["checkout", "-f", "-q", "--detach", commit]);
    lastTrees.set(repositoryRoot, tree);
  });

  const saveRootState = Effect.fn("Spotlight.saveRootState")(function* (repositoryRoot: string) {
    if (
      yield* gitProbe("savedHead", repositoryRoot, ["rev-parse", "--verify", "-q", SAVED_HEAD_REF])
    )
      return;
    const head = yield* gitProbe("rootHead", repositoryRoot, [
      "rev-parse",
      "--verify",
      "-q",
      "HEAD",
    ]);
    if (!head) {
      return yield* gitFailed("The main checkout has no commits yet.");
    }
    const branch = yield* gitProbe("rootBranch", repositoryRoot, ["symbolic-ref", "-q", "HEAD"]);
    const stash = yield* gitOutput("saveChanges", repositoryRoot, ["stash", "create"]);
    if (stash)
      yield* gitOutput("saveStash", repositoryRoot, ["update-ref", SAVED_STASH_REF, stash]);
    if (branch) {
      yield* gitOutput("saveBranch", repositoryRoot, ["symbolic-ref", SAVED_BRANCH_REF, branch]);
    }
    yield* gitOutput("saveHead", repositoryRoot, ["update-ref", SAVED_HEAD_REF, head]);
  });

  const restoreRootState = Effect.fn("Spotlight.restoreRootState")(function* (
    repositoryRoot: string,
  ) {
    const head = yield* gitProbe("savedHead", repositoryRoot, [
      "rev-parse",
      "--verify",
      "-q",
      SAVED_HEAD_REF,
    ]);
    if (!head) return;
    const branch = yield* gitProbe("savedBranch", repositoryRoot, [
      "symbolic-ref",
      "-q",
      "--short",
      SAVED_BRANCH_REF,
    ]);
    yield* gitOutput(
      "restore",
      repositoryRoot,
      branch ? ["checkout", "-f", "-q", branch] : ["checkout", "-f", "-q", "--detach", head],
    );
    const stash = yield* gitProbe("savedStash", repositoryRoot, [
      "rev-parse",
      "--verify",
      "-q",
      SAVED_STASH_REF,
    ]);
    if (stash) {
      const applied = yield* git(
        "restoreChanges",
        repositoryRoot,
        ["stash", "apply", "--index", stash],
        {
          allowNonZeroExit: true,
        },
      );
      if (applied.exitCode !== 0) {
        yield* Effect.logWarning("Spotlight could not reapply the main checkout's changes", {
          repositoryRoot,
          stash,
        });
      }
    }
    for (const ref of [SAVED_STASH_REF, SAVED_HEAD_REF]) {
      yield* gitProbe("dropRef", repositoryRoot, ["update-ref", "-d", ref]);
    }
    yield* gitProbe("dropBranch", repositoryRoot, ["symbolic-ref", "-d", SAVED_BRANCH_REF]);
  });

  const stopPoller = Effect.fn("Spotlight.stopPoller")(function* (repositoryRoot: string) {
    const fiber = pollers.get(repositoryRoot);
    pollers.delete(repositoryRoot);
    lastTrees.delete(repositoryRoot);
    if (fiber) yield* Fiber.interrupt(fiber);
  });

  const removeEntry = (repositoryRoot: string) =>
    SubscriptionRef.get(state).pipe(
      Effect.flatMap((current) =>
        persist(current.spotlights.filter((entry) => entry.repositoryRoot !== repositoryRoot)),
      ),
    );

  const turnOff = Effect.fn("Spotlight.turnOff")(function* (repositoryRoot: string) {
    yield* stopPoller(repositoryRoot);
    yield* restoreRootState(repositoryRoot);
    yield* removeEntry(repositoryRoot);
  });

  const tick = (entry: SpotlightEntry) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        if (!(yield* exists(entry.worktreePath))) {
          yield* Effect.logInfo("Spotlight's worktree is gone; restoring the main checkout", entry);
          // The poller is this fiber, so only drop its handle; returning ends the loop.
          pollers.delete(entry.repositoryRoot);
          lastTrees.delete(entry.repositoryRoot);
          yield* restoreRootState(entry.repositoryRoot);
          yield* removeEntry(entry.repositoryRoot);
          return false;
        }
        yield* sync(entry).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Spotlight sync failed", { ...entry, detail: error.detail }),
          ),
        );
        return true;
      }),
    );

  const startPoller = Effect.fn("Spotlight.startPoller")(function* (entry: SpotlightEntry) {
    const loop: Effect.Effect<void> = Effect.sleep(SYNC_INTERVAL).pipe(
      Effect.andThen(tick(entry).pipe(Effect.orElseSucceed(() => true))),
      Effect.flatMap((keepGoing) => (keepGoing ? loop : Effect.void)),
    );
    const fiber = yield* Effect.suspend(() => loop).pipe(Effect.forkIn(serviceScope));
    pollers.set(entry.repositoryRoot, fiber);
  });

  const set: SpotlightService["Service"]["set"] = Effect.fn("Spotlight.set")(
    function* (input, options) {
      return yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const checkouts = yield* resolveCheckouts(input.cwd);
          const { repositoryRoot } = checkouts;
          const current = yield* SubscriptionRef.get(state);
          const holder = current.spotlights.find(
            (entry) => entry.repositoryRoot === repositoryRoot,
          );

          if (!input.enabled) {
            if (holder) yield* turnOff(repositoryRoot);
            return { state: yield* SubscriptionRef.get(state), repositoryRoot };
          }
          if (checkouts.worktreePath === repositoryRoot) {
            return yield* new SpotlightError({
              reason: "not-a-worktree",
              detail:
                "This session works in the main checkout already, so there is nothing to spotlight.",
            });
          }
          if (holder?.worktreePath === checkouts.worktreePath) {
            return { state: current, repositoryRoot };
          }
          if (holder && !input.replace) {
            return yield* new SpotlightError({
              reason: "held-elsewhere",
              detail: "Spotlight is on in another session for this repository.",
              heldBy: holder.worktreePath,
            });
          }
          yield* assertNoOperation(repositoryRoot);
          yield* assertNoOperation(checkouts.worktreePath);
          if (options?.beforeCheckout) {
            yield* options.beforeCheckout(repositoryRoot).pipe(
              Effect.mapError(
                (error) =>
                  new SpotlightError({
                    reason: "checkout-busy",
                    detail: error.detail,
                  }),
              ),
            );
          }
          if (holder) yield* stopPoller(repositoryRoot);
          yield* saveRootState(repositoryRoot);
          const entry: SpotlightEntry = checkouts;
          yield* sync(entry).pipe(
            Effect.tapError(() =>
              restoreRootState(repositoryRoot).pipe(
                Effect.andThen(removeEntry(repositoryRoot)),
                Effect.ignoreCause({ log: true }),
              ),
            ),
          );
          yield* persist([
            ...current.spotlights.filter((item) => item.repositoryRoot !== repositoryRoot),
            entry,
          ]);
          yield* startPoller(entry);
          return { state: yield* SubscriptionRef.get(state), repositoryRoot };
        }),
      );
    },
  );

  const saved = yield* fs.readFileString(statePath).pipe(
    Effect.flatMap(decodeSpotlightFile),
    Effect.orElseSucceed((): SpotlightState => ({ spotlights: [] })),
  );
  yield* SubscriptionRef.set(state, saved);
  // Resume after a restart; a spotlight whose worktree is gone restores on its first tick.
  for (const entry of saved.spotlights) yield* startPoller(entry);

  return SpotlightService.of({ changes: SubscriptionRef.changes(state), set });
});

export const layer = Layer.effect(SpotlightService, make);
