import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import type { ServerDerivedPaths } from "./config.ts";
import { resolveBaseDir } from "./os-jank.ts";

const IMPORTED_ENTRIES = [
  "settings.json",
  "client-settings.json",
  "keybindings.json",
  "keybindings-migrations",
  "themes",
] as const;

/**
 * Kodibri keeps its own home, so a first start copies T3 Code's settings across once.
 * Only a fresh default home imports, and nothing that already exists is overwritten.
 */
export const importT3Settings = Effect.fn("importT3Settings")(function* (
  baseDir: string,
  derivedPaths: ServerDerivedPaths,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (baseDir !== (yield* resolveBaseDir(undefined))) return;
  if (yield* fs.exists(derivedPaths.dbPath).pipe(Effect.orElseSucceed(() => true))) return;

  const source = path.join(yield* HostProcess.HomeDirectory, ".t3", "userdata");
  const imported: Array<string> = [];
  for (const entry of IMPORTED_ENTRIES) {
    const from = path.join(source, entry);
    const to = path.join(derivedPaths.stateDir, entry);
    const copied = yield* Effect.gen(function* () {
      if (!(yield* fs.exists(from)) || (yield* fs.exists(to))) return false;
      yield* fs.copy(from, to);
      return true;
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not import a T3 Code setting.", { entry, cause }).pipe(
          Effect.as(false),
        ),
      ),
    );
    if (copied) imported.push(entry);
  }
  if (imported.length > 0) {
    yield* Effect.logInfo("Imported settings from T3 Code.", { source, imported });
  }
});
