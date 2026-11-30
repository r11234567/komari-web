import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { TrafficEvidenceHourSchema } from "@komari/proto/komari/metrics/v1/metrics_pb";
import { Theme } from "@radix-ui/themes";
import i18next from "i18next";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { initReactI18next } from "react-i18next";
import { TrafficHourPanel } from "@/components/admin/TrafficHourPanel";
import type { NodeBasicInfo } from "@/contexts/NodeListContext";
import en from "@/i18n/locales/en.json";
import "@radix-ui/themes/styles.css";
import "@/global.css";

const timestamp = (time: string) => timestampFromDate(new Date(time));
const row = create(TrafficEvidenceHourSchema, {
  hourUtc: timestamp("2026-11-28T12:00:00Z"), through: timestamp("2026-11-28T12:10:00Z"),
  observed: { rxBytes: 71_000_000n, txBytes: 80_000_000n },
  coverage: { sampler: "classic_tc", interfaceName: "eth0", coveredSeconds: 600, observationScope: "interface_counters", workloadState: "healthy" },
  workloads: { "gateway.service": { rxBytes: 69_000_000n, txBytes: 76_000_000n } },
});
const node = { traffic_limit: 0 } as NodeBasicInfo;
const previous = create(TrafficEvidenceHourSchema, {
  observed: row.observed, hourUtc: timestamp("2026-11-25T12:00:00Z"), through: timestamp("2026-11-25T13:00:00Z"),
  coverage: { ...row.coverage!, coveredSeconds: 3600 },
  workloads: { "older.service": { rxBytes: 3_000_000n, txBytes: 1_000_000n }, "session-1.scope": {rxBytes: 500n} },
  socketProgramState:"healthy", socketPrograms:[{workload:"session-1.scope",comm:"curl",bytes:{rxBytes:500n}}],
  localTcpState:"healthy", localUnixState:"unavailable",
  localExchanges:[{sourceWorkload:"gateway.service",targetWorkload:"site.service",transport:"tcp",bytes:900n},
    {sourceWorkload:"site.service",targetWorkload:"gateway.service",transport:"tcp",bytes:200n},
    {sourceWorkload:"init.scope",targetWorkload:"rescue.service",transport:"unix",bytes:8589935552n}],
  containerPathState:"partial",containerPaths:[{containerId:"a".repeat(64),displayName:"watchtower",path:"uplink",bytes:{rxBytes:800n}}],
});
export function Fixture() {
  const [count, setCount] = useState(24);
  return <Theme>
    <button onClick={() => setCount(24)}>24h</button><button onClick={() => setCount(168)}>7d</button>
    <TrafficHourPanel rows={[row, previous]} now={Date.parse("2026-11-28T12:12:00Z") / 1000} count={count} node={node} />
  </Theme>;
}
void i18next.use(initReactI18next).init({ lng: "en", resources: { en: { translation: en } } }).then(() => {
  createRoot(document.getElementById("root")!).render(<Fixture />);
});
