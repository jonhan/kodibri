---
name: sync-upstream
description: Merge the latest T3 Code (the upstream parent repo, pingdotgg/t3code) into this Kodibri fork, resolve merge conflicts while keeping Kodibri's changes, and make a fresh build. Use when asked to sync, update or rebase the fork on upstream, pull upstream changes, or "fetch from the parent repo".
---

# Sync Kodibri with upstream T3 Code

Kodibri is a fork of [pingdotgg/t3code](https://github.com/pingdotgg/t3code). This skill brings upstream's `main` into the current branch with a merge (never a rebase or force-push: the fork's history is shared), keeps every Kodibri change, and proves the result builds.

## 1. Prepare

1. `git status --porcelain` must be empty. If it is not, stop and ask the user what to do with the changes; never stash or discard them yourself.
2. Note the current branch and `HEAD` (`git rev-parse HEAD`) so you can report what changed and the user can return to it.
3. Add the remote once, then fetch:

```bash
git remote get-url upstream || git remote add upstream https://github.com/pingdotgg/t3code.git
```

```bash
git fetch upstream main
```

4. `git log --oneline HEAD..upstream/main | wc -l` tells you how much is coming. If it is 0, say the fork is already up to date and stop.

## 2. Merge

```bash
git merge --no-edit upstream/main
```

If it completes cleanly, go to step 4.

## 3. Resolve conflicts

List them with `git diff --name-only --diff-filter=U`. Resolve each file on its own; never resolve the whole merge with `-X ours`, `-X theirs` or `git checkout --ours .`, which drops upstream fixes or Kodibri features wholesale.

The rule: **keep upstream's change and re-apply Kodibri's intent on top of it.** Read both sides (`git diff :1:<file> :2:<file>` is ours, `:1:` vs `:3:` is theirs) before editing.

What Kodibri changes, so you can recognise our side of a conflict:

- **Mint theme.** `MINT_THEME` in `packages/shared/src/themePalettes.ts` (plus its id in `BUILT_IN_THEME_IDS`), the theme lists in `apps/web/src/themePalette.ts` and `apps/web/src/components/settings/ThemeSettings.tsx`, and the `mint` names in both mobile appearance screens. If upstream adds a theme role or a built-in theme, give `MINT_THEME` a value for every new role (light and dark) and keep `mint` in every list.
- **Branding.** `APP_BASE_NAME = "Kodibri"` in `apps/web/src/branding.ts` and `apps/desktop/src/app/DesktopEnvironment.ts`; `KodibriMark.tsx` in `apps/web/src/components` and `apps/mobile/src/components`, used where upstream uses the T3 wordmark; the web favicons and icons under `assets/*/` and `apps/web/public/`, and the name in `apps/web/public/manifest.webmanifest`. If upstream adds a new use of `T3Wordmark`, point it at `KodibriIcon`/`KodibriAppIcon` instead.
- **Spotlight**, once it exists: search for `spotlight` to find its files.

Special files:

| File                                                                | How to resolve                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm-lock.yaml`                                                    | Take upstream's (`git checkout --theirs pnpm-lock.yaml`), then `vp i` regenerates it for our `package.json`s.                                                                                                                                                                                                                                     |
| `apps/{web,mobile,desktop}/src/i18n/translations/*.json`            | Take upstream's. Run `vp run i18n:generate` in that app to learn which keys Kodibri strings add or drop, then `git checkout --theirs` the catalogs again and make only those key changes by hand (the generator reflows the web catalogs). Translate new keys from the existing translation with the name swapped. `vp run i18n:check` must pass. |
| `apps/mobile/generated-uniwind-*`, `apps/mobile/uniwind-types.d.ts` | Take upstream's, then `vp run generate` in `apps/mobile`, and make sure `mint-light`/`mint-dark` are in the theme names.                                                                                                                                                                                                                          |
| Binary icons (`*.png`, `*.ico`)                                     | Keep ours (`git checkout --ours <file>`).                                                                                                                                                                                                                                                                                                         |
| A file upstream deleted that Kodibri changed                        | Ask the user unless the Kodibri change moved with it (then re-apply it where upstream moved the code).                                                                                                                                                                                                                                            |

After each file: no `<<<<<<<`, `=======` or `>>>>>>>` left (`git diff --check`), then `git add <file>`. If a conflict needs a product decision you cannot make from the code (two features that genuinely contradict), stop and ask; `git merge --abort` returns to the starting point.

Finish with `git commit --no-edit`.

## 4. Verify and build

Run these from the repo root, in order, and fix what fails before going on (fixes go in a separate commit after the merge commit):

```bash
vp i
```

```bash
vp run check
```

```bash
vp run i18n:check
```

```bash
vp run build
```

Use `vp run build:desktop:bundle` instead of, or after, `vp run build` when the user asked for an installable desktop app. Do not run the repo-wide test suite unless asked; CI owns it. Run `vp test run <files>` for files you changed while resolving conflicts.

## 5. Report

Tell the user: how many upstream commits came in, the conflicted files and how each was resolved (one line each), anything you were unsure of, and the build result. Do not push or open a pull request unless the user asks.
