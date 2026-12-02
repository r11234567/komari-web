/** Schedule passive reads only while the document is visible. */
export function startForegroundPolling(
  load: (signal: AbortSignal) => void | Promise<void>,
  delayMs: number | (() => number),
  { delayFirst = false } = {},
) {
  const page = document;
  if (page.hidden) delayFirst = false;
  let session: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const delay = () => typeof delayMs === "function" ? delayMs() : delayMs;

  const stop = () => {
    clearTimeout(timer);
    session?.abort();
    session = undefined;
  };

  const visibility = () => {
    if (page.hidden) {
      stop();
      return;
    }
    if (session) return;
    const controller = new AbortController();
    session = controller;
    const run = async () => {
      if (controller.signal.aborted || page.hidden) return;
      try {
        await load(controller.signal);
      } catch (error) {
        if (!controller.signal.aborted) console.error("Foreground poll failed", error);
      } finally {
        if (!controller.signal.aborted && !page.hidden) {
          timer = setTimeout(() => void run(), delay());
        }
      }
    };
    if (delayFirst) timer = setTimeout(() => void run(), delay());
    else void run();
    delayFirst = false;
  };

  page.addEventListener("visibilitychange", visibility);
  visibility();
  return () => {
    page.removeEventListener("visibilitychange", visibility);
    stop();
  };
}
