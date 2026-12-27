export interface ReturnRouteBatchCreateResult {
  succeeded: string[];
  failed: Array<{ client: string; error: unknown }>;
  dispatched: number;
}

/**
 * Creates return-route tasks sequentially per client and tracks which clients
 * succeeded vs failed so retries never re-submit already-created tasks.
 */
export async function runReturnRouteBatchCreate(
  clients: readonly string[],
  createOne: (client: string) => Promise<{ dispatched?: boolean } | null | undefined>,
): Promise<ReturnRouteBatchCreateResult> {
  const succeeded: string[] = [];
  const failed: Array<{ client: string; error: unknown }> = [];
  let dispatched = 0;

  const uniqueClients = Array.from(new Set(clients));
  for (const client of uniqueClients) {
    try {
      const result = await createOne(client);
      succeeded.push(client);
      if (result?.dispatched) dispatched += 1;
    } catch (error) {
      failed.push({ client, error });
    }
  }

  return { succeeded, failed, dispatched };
}
