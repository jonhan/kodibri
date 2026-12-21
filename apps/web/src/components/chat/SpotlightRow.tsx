import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, Var } from "gt-react";
import { LampDeskIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { useThreadSpotlight } from "../../state/spotlight";
import { ThreadDetailsControl } from "./ThreadDetailsControl";

/** Puts this worktree's files in the project's main checkout, for tools that only run there. */
export function SpotlightRow({ threadRef }: { threadRef: ScopedThreadRef }) {
  const { status, holderTitle, pending, canToggle, toggle } = useThreadSpotlight(threadRef);
  if (status.kind === "unavailable") return null;
  const on = status.kind === "on";
  return (
    <ThreadDetailsControl
      part="row"
      multiline
      role="switch"
      aria-checked={on}
      disabled={!canToggle || pending}
      onClick={() => void toggle()}
      data-testid="spotlight-row"
    >
      <LampDeskIcon className={cn("text-muted-foreground", on && "text-primary")} />
      <span className="flex min-w-0 flex-1 flex-col items-start">
        <T>
          <span>Spotlight</span>
        </T>
        <span className="max-w-full truncate text-muted-foreground text-xs">
          {on ? (
            <T>Main checkout shows this session's files</T>
          ) : status.kind === "elsewhere" ? (
            holderTitle === null ? (
              <T>On in another session</T>
            ) : (
              <T>
                On in “<Var>{holderTitle}</Var>”
              </T>
            )
          ) : (
            <T>Test this session in the main checkout</T>
          )}
        </span>
      </span>
      <span
        aria-hidden
        className={cn(
          "inline-flex h-4.5 w-7.5 shrink-0 items-center rounded-full p-0.5 transition-colors",
          on ? "justify-end bg-primary" : "justify-start bg-input",
        )}
      >
        <span className="size-3.5 rounded-full bg-background shadow-sm/5" />
      </span>
    </ThreadDetailsControl>
  );
}
