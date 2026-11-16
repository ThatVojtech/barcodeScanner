import { ui } from "./feedback.svelte";
import { ask } from "./askLocation.svelte";

/**
 * Scans that come while the previous one is still being saved (slow Wi-Fi) are not thrown away:
 * they wait in line and are handled one by one, in order. The line also waits while a window is
 * open (red alert, "which product is it?", "where is it?") and continues once it is closed.
 */
export function scanQueue(
  handle: (code: string) => Promise<unknown>,
  opts: {
    wait?: () => boolean;
    onQueued?: (waiting: number) => void;
    max?: number;
  } = {},
) {
  let pending = 0;
  let chain: Promise<void> = Promise.resolve();
  const blocked = () => Boolean(ui.alert || ask.value || opts.wait?.());
  return {
    /** false = the line is full (scan refused) */
    push(code: string): boolean {
      if (pending >= (opts.max ?? 30)) return false;
      pending++;
      if (pending > 1) opts.onQueued?.(pending - 1);
      chain = chain.then(async () => {
        try {
          while (blocked()) await new Promise((r) => setTimeout(r, 120));
          await handle(code);
        } catch {
          /* the handler reports its own errors */
        } finally {
          pending--;
        }
      });
      return true;
    },
    get waiting() {
      return pending;
    },
  };
}
