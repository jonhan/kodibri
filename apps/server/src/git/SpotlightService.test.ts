import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as SpotlightService from "./SpotlightService.ts";

const layerTest = SpotlightService.layer.pipe(
  Layer.provideMerge(GitVcsDriver.layer),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-spotlight-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  GitVcsDriver.GitVcsDriver.use((driver) =>
    driver.execute({ operation: "Spotlight.test", cwd, args, timeoutMs: 10_000 }),
  ).pipe(Effect.map((result) => result.stdout.trim()));

const makeRepository = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const base = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "spotlight-" }));
  const root = path.join(base, "main");
  const worktree = path.join(base, "feature");
  yield* fs.makeDirectory(root);
  yield* git(root, "init", "-q", "-b", "main");
  yield* git(root, "config", "user.name", "Test");
  yield* git(root, "config", "user.email", "test@example.com");
  yield* fs.writeFileString(path.join(root, ".gitignore"), ".env\n");
  yield* fs.writeFileString(path.join(root, "app.txt"), "main\n");
  yield* git(root, "add", "-A");
  yield* git(root, "commit", "-q", "-m", "init");
  yield* git(root, "worktree", "add", "-q", "-b", "feature", worktree);
  yield* fs.writeFileString(path.join(root, ".env"), "SECRET=1\n");
  const read = (dir: string, file: string) =>
    fs.readFileString(path.join(dir, file)).pipe(Effect.orElseSucceed(() => null));
  return { fs, path, root, worktree, read };
});

it.effect(
  "puts a worktree's files in the main checkout and restores it, keeping ignored files",
  () =>
    Effect.gen(function* () {
      const { fs, path, root, worktree, read } = yield* makeRepository;
      const spotlight = yield* SpotlightService.SpotlightService;
      yield* fs.writeFileString(path.join(root, "app.txt"), "main, uncommitted\n");
      yield* fs.writeFileString(path.join(worktree, "app.txt"), "feature\n");
      yield* fs.writeFileString(path.join(worktree, "new.txt"), "untracked in worktree\n");

      const on = yield* spotlight.set({ cwd: worktree, enabled: true });
      assert.deepStrictEqual(on.state.spotlights, [
        { repositoryRoot: root, worktreePath: worktree },
      ]);
      assert.strictEqual(yield* read(root, "app.txt"), "feature\n");
      assert.strictEqual(yield* read(root, "new.txt"), "untracked in worktree\n");
      assert.strictEqual(yield* read(root, ".env"), "SECRET=1\n");
      // The worktree's own index and status are untouched.
      assert.strictEqual(yield* git(worktree, "status", "--porcelain"), "M app.txt\n?? new.txt");

      const again = yield* spotlight.set({ cwd: worktree, enabled: true });
      assert.deepStrictEqual(again.state, on.state);

      const off = yield* spotlight.set({ cwd: worktree, enabled: false });
      assert.deepStrictEqual(off.state.spotlights, []);
      assert.strictEqual(yield* git(root, "symbolic-ref", "--short", "HEAD"), "main");
      assert.strictEqual(yield* read(root, "app.txt"), "main, uncommitted\n");
      assert.strictEqual(yield* read(root, "new.txt"), null);
      assert.strictEqual(yield* read(root, ".env"), "SECRET=1\n");
      assert.strictEqual(yield* git(root, "for-each-ref", "refs/kodibri"), "");
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("moves only with replace when another worktree holds the spotlight", () =>
  Effect.gen(function* () {
    const { fs, path, root, worktree, read } = yield* makeRepository;
    const spotlight = yield* SpotlightService.SpotlightService;
    const other = path.join(path.dirname(worktree), "other");
    yield* git(root, "worktree", "add", "-q", "-b", "other", other);
    yield* fs.writeFileString(path.join(other, "app.txt"), "other\n");

    yield* spotlight.set({ cwd: worktree, enabled: true });
    const error = yield* spotlight.set({ cwd: other, enabled: true }).pipe(Effect.flip);
    assert.strictEqual(error.reason, "held-elsewhere");
    assert.strictEqual(error.heldBy, worktree);

    yield* spotlight.set({ cwd: other, enabled: true, replace: true });
    assert.strictEqual(yield* read(root, "app.txt"), "other\n");
    yield* spotlight.set({ cwd: other, enabled: false });
    assert.strictEqual(yield* git(root, "symbolic-ref", "--short", "HEAD"), "main");
    assert.strictEqual(yield* read(root, "app.txt"), "main\n");
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);
