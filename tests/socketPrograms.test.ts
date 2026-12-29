import test from "node:test";
import assert from "node:assert/strict";

import type { TrafficEvidenceHour } from "@komari/proto/komari/metrics/v1/metrics_pb";
import { socketProgramTotals } from "../src/utils/socketPrograms.ts";
test("aggregate socket creator counters only for selected hours; older hours have unknown coverage", () => {
  const a = ({ socketProgramState: "healthy", socketPrograms: [{ workload:"session-1.scope",comm:"curl",bytes:{rxBytes:3n,txBytes:4n}}] } as TrafficEvidenceHour);
  const b = ({ socketProgramState: "partial", otherSocketPrograms:{txBytes:7n} } as TrafficEvidenceHour);
  const old = {} as TrafficEvidenceHour;
  const range = socketProgramTotals([old,a,b]);
  assert.equal(range.healthy,1); assert.equal(range.otherTX,7n);
  assert.deepEqual(range.groups.get("session-user.scope")?.get("curl"),{rx:3n,tx:4n});
  assert.equal(socketProgramTotals([old,b]).groups.size,0);
});
