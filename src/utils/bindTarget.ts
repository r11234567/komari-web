export interface BindCandidateRef {
  agentId: string;
  name?: string;
}

export interface BindServerRef {
  uuid: string;
  name?: string;
}

export interface ResolvedBindTarget {
  agentId: string;
  name: string;
}

/**
 * Resolves the display name and UUID for the red bind-confirmation dialog
 * across migration, recommended-candidate, and manual-select flows.
 */
export function resolveBindConfirmTarget(
  requestedAgentId: string,
  bindTarget: string,
  candidates: readonly BindCandidateRef[],
  allServers: readonly BindServerRef[],
): ResolvedBindTarget | null {
  const agentId = (requestedAgentId || bindTarget).trim();
  if (!agentId) return null;

  const candidate = candidates.find((item) => item.agentId === agentId);
  if (candidate?.name?.trim()) {
    return { agentId, name: candidate.name.trim() };
  }

  const server = allServers.find((item) => item.uuid === agentId);
  if (server?.name?.trim()) {
    return { agentId, name: server.name.trim() };
  }

  return { agentId, name: agentId };
}
