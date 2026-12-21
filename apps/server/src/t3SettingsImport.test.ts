import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { deriveServerPaths } from "./config.ts";
import { importT3Settings } from "./t3SettingsImport.ts";

const setup = Effect.fn(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "t3-import-" }));
  const t3State = path.join(home, ".t3", "userdata");
  yield* fs.makeDirectory(path.join(t3State, "themes"), { recursive: true });
  yield* fs.writeFileString(path.join(t3State, "settings.json"), '{"from":"t3"}');
  yield* fs.writeFileString(path.join(t3State, "keybindings.json"), "[]");
  yield* fs.writeFileString(path.join(t3State, "themes", "dusk.json"), "{}");
  yield* fs.writeFileString(path.join(t3State, "statev2.sqlite"), "threads");
  const baseDir = path.join(home, ".kodibri");
  const paths = yield* deriveServerPaths(baseDir, undefined);
  yield* fs.makeDirectory(paths.stateDir, { recursive: true });
  return { fs, path, home, baseDir, paths };
});

describe("importT3Settings", () => {
  it.effect("copies T3 Code settings into a fresh home without overwriting or taking threads", () =>
    Effect.gen(function* () {
      const { fs, path, home, baseDir, paths } = yield* setup();
      yield* fs.writeFileString(paths.keybindingsConfigPath, '[{"mine":true}]');

      yield* importT3Settings(baseDir, paths).pipe(
        Effect.provideService(HostProcess.HomeDirectory, home),
      );

      expect(yield* fs.readFileString(paths.settingsPath)).toBe('{"from":"t3"}');
      expect(yield* fs.readFileString(paths.keybindingsConfigPath)).toBe('[{"mine":true}]');
      expect(yield* fs.exists(path.join(paths.environmentThemesDir, "dusk.json"))).toBe(true);
      expect(yield* fs.exists(paths.dbPath)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("leaves a home that already has data, or a custom home, alone", () =>
    Effect.gen(function* () {
      const { fs, path, home, baseDir, paths } = yield* setup();
      yield* fs.writeFileString(paths.dbPath, "existing");
      yield* importT3Settings(baseDir, paths).pipe(
        Effect.provideService(HostProcess.HomeDirectory, home),
      );
      expect(yield* fs.exists(paths.settingsPath)).toBe(false);

      const custom = yield* deriveServerPaths(path.join(home, "elsewhere"), undefined);
      yield* fs.makeDirectory(custom.stateDir, { recursive: true });
      yield* importT3Settings(path.join(home, "elsewhere"), custom).pipe(
        Effect.provideService(HostProcess.HomeDirectory, home),
      );
      expect(yield* fs.exists(custom.settingsPath)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
