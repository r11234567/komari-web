import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { TrafficEvidenceHourSchema } from "@komari/proto/komari/metrics/v1/metrics_pb";
import { Theme } from "@radix-ui/themes";
import i18next from "i18next";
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
void i18next.use(initReactI18next).init({ lng: "en", resources: { en: { translation: en } } }).then(() => {
  createRoot(document.getElementById("root")!).render(<Theme><TrafficHourPanel rows={[row]} now={Date.parse("2026-11-28T12:12:00Z") / 1000} count={24} node={node} /></Theme>);
});
