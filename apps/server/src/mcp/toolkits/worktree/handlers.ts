import { OrchestratorMcpFailure, WorktreeMcpFailure } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Project from "../../../project/ProjectService.ts";
import { readThread, unavailable } from "../../threadAccess.ts";
import * as Effect from "effect/Effect";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as WorktreeMcpService from "../../WorktreeMcpService.ts";
import * as SpotlightService from "../../../git/SpotlightService.ts";
import { assertCheckoutIdle } from "../../../git/sharedCheckoutGuard.ts";
import { WorktreeToolkit } from "./tools.ts";

const handlers = {
  t3_worktree_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const context = yield* McpInvocationContext.McpInvocationContext;
      if (!context.capabilities.has("worktree"))
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "This credential cannot inspect worktrees.",
        });
      const { threadId, ...refs } = input;
      const {
        projection: { thread },
      } = yield* readThread(threadId);
      const projects = yield* Project.ProjectService;
      const project = yield* projects.getById(thread.projectId).pipe(Effect.mapError(unavailable));
      if (Option.isNone(project))
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The project was not found.",
        });
      const service = yield* WorktreeMcpService.WorktreeMcpService;
      return yield* service
        .listRefs({
          ...refs,
          worktreePath: thread.worktreePath,
          workspaceRoot: project.value.workspaceRoot,
        })
        .pipe(Effect.mapError(unavailable));
    }),
  ),
  t3_worktree_handoff: McpToolAccess.actsAsCaller((input, activeRunId) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* WorktreeMcpService.WorktreeMcpService;
      return yield* service.handoff(scope, input, activeRunId);
    }),
  ),
  t3_worktree_spotlight: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const context = yield* McpInvocationContext.McpInvocationContext;
      if (!context.capabilities.has("worktree"))
        return yield* new WorktreeMcpFailure({
          code: "capability_denied",
          message: "This credential cannot change worktrees.",
        });
      const {
        projection: { thread },
      } = yield* readThread();
      if (thread.worktreePath === null)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "This thread works in the main checkout, so there is nothing to spotlight.",
        });
      const spotlight = yield* SpotlightService.SpotlightService;
      const guard = yield* Effect.context<Effect.Services<ReturnType<typeof assertCheckoutIdle>>>();
      const { state } = yield* spotlight.set(
        { cwd: thread.worktreePath, ...input },
        {
          beforeCheckout: (root) =>
            assertCheckoutIdle("Spotlight.set", root).pipe(Effect.provide(guard)),
        },
      );
      return state;
    }),
  ),
  t3_worktree_status: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* WorktreeMcpService.WorktreeMcpService;
      return yield* service.status(scope);
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof WorktreeToolkit.tools>;

export const layer = McpToolAccess.toLayer(WorktreeToolkit, handlers);
