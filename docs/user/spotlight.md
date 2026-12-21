# Spotlight

Spotlight lets you test a worktree thread's changes in your project's main checkout, where your dev server, simulator, `.env` files and installed dependencies already live.

## Turn it on

Open a worktree thread's details panel and turn on **Spotlight** under the branch. You can also press <kbd>Cmd</kbd>/<kbd>Ctrl</kbd>+<kbd>T</kbd> or pick **Turn on Spotlight** in the command palette. On mobile, use the **Spotlight** row in the thread's Git sheet, or <kbd>Cmd</kbd>+<kbd>T</kbd> on an iPad keyboard.

While Spotlight is on, the main checkout shows the thread's files, including uncommitted edits, and follows new edits every couple of seconds. A lamp marks the thread in the sidebar.

## What to expect

- **Ignored files stay put.** Only files Git tracks or would track are copied. `node_modules`, build output and `.env` files in the main checkout are left alone.
- **Changes flow one way.** Edits you make in the main checkout are not copied back to the worktree, and the next sync can overwrite them. Make changes in the thread.
- **One thread at a time per project.** Turning Spotlight on in another thread asks before moving it.
- **Turning it off restores the main checkout.** Its branch and any uncommitted changes it had come back. If the worktree is deleted, Spotlight turns off on its own.
- Spotlight won't start while a merge, rebase or cherry-pick is in progress, or while another thread is running in the main checkout.

Agents can turn Spotlight on and off for their own worktree with the `t3_worktree_spotlight` tool.
