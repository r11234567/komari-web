export interface ApiTokenScopeDef {
  value:
    | "nodes:read"
    | "metrics:read"
    | "latency:read"
    | "traffic:read"
    | "qga:read"
    | "qga:archives:read"
    | "plugins:read";
  i18nKey: string;
  descKey: string;
  group: "basic" | "sensitive";
  sensitive: boolean;
}

export const API_TOKEN_SCOPES: readonly ApiTokenScopeDef[] = [
  {
    value: "nodes:read",
    i18nKey: "api_tokens.nodes_read",
    descKey: "api_tokens.nodes_read_desc",
    group: "basic",
    sensitive: false,
  },
  {
    value: "metrics:read",
    i18nKey: "api_tokens.metrics_read",
    descKey: "api_tokens.metrics_read_desc",
    group: "basic",
    sensitive: false,
  },
  {
    value: "latency:read",
    i18nKey: "api_tokens.latency_read",
    descKey: "api_tokens.latency_read_desc",
    group: "basic",
    sensitive: false,
  },
  {
    value: "plugins:read",
    i18nKey: "api_tokens.plugins_read",
    descKey: "api_tokens.plugins_read_desc",
    group: "basic",
    sensitive: false,
  },
  {
    value: "traffic:read",
    i18nKey: "api_tokens.traffic_read",
    descKey: "api_tokens.traffic_read_desc",
    group: "sensitive",
    sensitive: true,
  },
  {
    value: "qga:read",
    i18nKey: "api_tokens.qga_read",
    descKey: "api_tokens.qga_read_desc",
    group: "sensitive",
    sensitive: true,
  },
  {
    value: "qga:archives:read",
    i18nKey: "api_tokens.qga_archives_read",
    descKey: "api_tokens.qga_archives_read_desc",
    group: "sensitive",
    sensitive: true,
  },
] as const;

export const API_TOKEN_SCOPE_MAP: Record<string, ApiTokenScopeDef> = Object.fromEntries(
  API_TOKEN_SCOPES.map((scope) => [scope.value, scope]),
);

export interface ApiTokenInput {
  name: string;
  scopes: string[];
  agentIds: string[];
  allAgents: boolean;
  expiresAt: { seconds: bigint; nanos: number };
  allowedCidrs: string[];
  replacesTokenId: string;
}

// Same public policy binding as apiTokenCreateTargets on the server.
export function apiTokenPolicyTargets(input: ApiTokenInput): string[] {
  return [
    input.name,
    JSON.stringify(input.scopes),
    JSON.stringify(input.agentIds),
    String(input.allAgents),
    `${input.expiresAt.seconds}:${input.expiresAt.nanos}`,
    JSON.stringify(input.allowedCidrs),
    input.replacesTokenId,
  ];
}

export function apiTokenExpiryInput(now = Date.now()): string {
  const date = new Date(now + 30 * 86400_000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
