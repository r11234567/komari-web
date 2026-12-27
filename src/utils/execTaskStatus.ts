import { OperationState } from "@komari/proto/komari/common/v1/common_pb";

export type ExecTaskStatusKind =
  | "running"
  | "cancelling"
  | "cancelled"
  | "timeout"
  | "disconnected"
  | "success"
  | "failed";

export type ExecTaskStatusColor = "blue" | "orange" | "gray" | "green" | "red";

export interface ExecTaskStatusResult {
  status: ExecTaskStatusKind;
  color: ExecTaskStatusColor;
}

/**
 * Resolves display status strictly from OperationState before falling back
 * to exitCode. Proto3 defaults exitCode to 0, so FAILED and CANCELLED must
 * never be downgraded to success when exitCode is 0.
 */
export function resolveExecTaskStatus(
  state: OperationState | undefined,
  finishedAt: string | null,
  exitCode: number | null,
  streamError?: string | null,
): ExecTaskStatusResult {
  if (state === OperationState.CANCELLED) {
    return { status: "cancelled", color: "gray" };
  }
  if (state === OperationState.DEADLINE_EXCEEDED) {
    return { status: "timeout", color: "orange" };
  }
  if (state === OperationState.FAILED) {
    return { status: "failed", color: "red" };
  }
  if (state === OperationState.SUCCEEDED) {
    return { status: "success", color: "green" };
  }
  if (streamError && streamError.trim().length > 0) {
    return { status: "disconnected", color: "orange" };
  }
  if (state === OperationState.CANCEL_REQUESTED) {
    return { status: "cancelling", color: "orange" };
  }
  if (
    state === OperationState.QUEUED ||
    state === OperationState.RUNNING ||
    finishedAt === null
  ) {
    return { status: "running", color: "blue" };
  }
  return exitCode === 0
    ? { status: "success", color: "green" }
    : { status: "failed", color: "red" };
}
