const INPUT_CHUNK_BYTES = 64 << 10;
const MAX_PENDING_INPUT_BYTES = 1 << 20;

type PendingCommand =
  | { kind: "input"; chunks: Uint8Array[]; bytes: number }
  | { kind: "resize"; rows: number; columns: number };

// Keep ordering, but batch input arriving during a slow request into the next
// request instead of making an ever-growing one-RPC-per-keystroke promise chain.
export function createTerminalCommandQueue(options: {
  signal: AbortSignal;
  input: (sequence: bigint, data: Uint8Array) => Promise<unknown>;
  resize: (sequence: bigint, rows: number, columns: number) => Promise<unknown>;
  onError: (error: unknown) => void;
}) {
  const pending: PendingCommand[] = [];
  let pendingBytes = 0;
  let sequence = 0n;
  let sending = false;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const dispose = () => {
    closed = true;
    clearTimeout(timer);
    timer = undefined;
    pending.length = 0;
    pendingBytes = 0;
    options.signal.removeEventListener("abort", dispose);
  };
  const fail = (error: unknown) => {
    if (closed || options.signal.aborted) return;
    dispose();
    options.onError(error);
  };
  const pump = async () => {
    timer = undefined;
    if (closed || sending || options.signal.aborted) return;
    sending = true;
    try {
      while (!closed && !options.signal.aborted && pending.length) {
        const command = pending.shift()!;
        const next = ++sequence;
        if (command.kind === "input") {
          const data = new Uint8Array(command.bytes);
          let offset = 0;
          for (const chunk of command.chunks) {
            data.set(chunk, offset);
            offset += chunk.byteLength;
          }
          await options.input(next, data);
          pendingBytes = Math.max(0, pendingBytes - command.bytes);
        } else {
          await options.resize(next, command.rows, command.columns);
        }
      }
    } catch (error) {
      fail(error);
    } finally {
      sending = false;
    }
  };
  const schedule = () => {
    if (!sending && timer === undefined) timer = setTimeout(() => void pump(), 8);
  };
  options.signal.addEventListener("abort", dispose, { once: true });
  return {
    input(data: Uint8Array) {
      if (closed || options.signal.aborted || data.byteLength === 0) return;
      if (pendingBytes + data.byteLength > MAX_PENDING_INPUT_BYTES) {
        if (!options.signal.aborted) {
          options.onError(new Error("Terminal input backlog exceeded limit"));
        }
        return;
      }
      pendingBytes += data.byteLength;
      for (let offset = 0; offset < data.byteLength;) {
        let last = pending[pending.length - 1];
        if (last?.kind !== "input" || last.bytes === INPUT_CHUNK_BYTES) {
          last = { kind: "input", chunks: [], bytes: 0 };
          pending.push(last);
        }
        const end = Math.min(data.byteLength, offset + INPUT_CHUNK_BYTES - last.bytes);
        last.chunks.push(data.slice(offset, end));
        last.bytes += end - offset;
        offset = end;
      }
      schedule();
    },
    resize(rows: number, columns: number) {
      if (closed || options.signal.aborted) return;
      const last = pending[pending.length - 1];
      if (last?.kind === "resize") {
        last.rows = rows;
        last.columns = columns;
      } else {
        pending.push({ kind: "resize", rows, columns });
      }
      schedule();
    },
    dispose,
  };
}

// ACK the highest consumed sequence without stalling output on a network RTT.
// There is at most one RPC in flight and one cumulative sequence pending.
export function createTerminalEventAcknowledger(options: {
  signal: AbortSignal;
  acknowledge: (sequence: bigint) => Promise<unknown>;
  onError: (error: unknown) => void;
  shouldRetry?: (error: unknown) => boolean;
  maxConsecutiveFailures?: number;
  retryDelayMs?: (attempt: number) => number;
}) {
  const maxFailures = Math.max(1, options.maxConsecutiveFailures ?? 3);
  const retryDelay = options.retryDelayMs ?? ((attempt: number) => Math.min(2_000, 250 * 2 ** (attempt - 1)));
  let latest = 0n;
  let accepted = 0n;
  let consecutiveFailures = 0;
  let sending = false;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const dispose = () => {
    closed = true;
    clearTimeout(timer);
    timer = undefined;
    options.signal.removeEventListener("abort", dispose);
  };
  const schedule = (delayMs = 50) => {
    if (closed || sending || timer !== undefined || latest <= accepted) return;
    timer = setTimeout(() => void flush(), delayMs);
  };
  const flush = async () => {
    timer = undefined;
    if (closed || options.signal.aborted) return;
    sending = true;
    const sequence = latest;
    let nextDelay = 50;
    try {
      await options.acknowledge(sequence);
      accepted = sequence;
      consecutiveFailures = 0;
    } catch (error) {
      if (closed || options.signal.aborted) return;
      if (options.shouldRetry?.(error) && consecutiveFailures + 1 < maxFailures) {
        consecutiveFailures += 1;
        nextDelay = retryDelay(consecutiveFailures);
      } else {
        dispose();
        options.onError(error);
        return;
      }
    } finally {
      sending = false;
      schedule(nextDelay);
    }
  };
  options.signal.addEventListener("abort", dispose, { once: true });
  return {
    accept(sequence: bigint) {
      if (closed || options.signal.aborted) return;
      if (sequence > latest) latest = sequence;
      schedule();
    },
    dispose,
  };
}
