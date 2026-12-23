import { useNodeList } from "@/contexts/NodeListContext";
import { formatTraffic, trafficResetDescription, trafficResetInstant, trafficResetRemaining } from "@/utils/trafficDisplay";
import { trafficUnitFromLimitBytes } from "@/utils/trafficQuota";

export default function TrafficUsageSummary({ uuid }: { uuid: string }) {
  const context = useNodeList(false);
  const node = context?.nodeList?.find((node) => node.uuid === uuid);
  const value = node?.trafficAccounting;
  if (!value) return null;
  const unit = trafficUnitFromLimitBytes(node.traffic_limit);
  const unavailable = !value.cycleAvailable && (value.resetDay ?? 0) > 0;
  const remaining = value.nextReset ? trafficResetRemaining(value.nextReset) : "";
  return <div className="km-traffic-accounting text-xs text-[var(--gray-11)] space-y-1" aria-label="流量计费周期">
    <div>{value.cycleAvailable && node.traffic_limit > 0 && node.traffic_limit_type && value.countingType
      ? `本期计费：${formatTraffic(value.billable, unit)}（${value.countingType}） · `
      : value.cycleAvailable ? "本期流量：" : "Agent 累计："}↑ {formatTraffic(value.up, unit)} / ↓ {formatTraffic(value.down, unit)}</div>
    <div>{trafficResetDescription(value)}</div>
    {value.nextReset && (
      <div>下次重置：{trafficResetInstant(value.nextReset, value.resetTimezone)}{remaining ? `（还有 ${remaining}）` : ""}</div>
    )}
    {unavailable && <div role="status">本期历史不完整，暂显示 Agent 累计；请按提供商真实用量校准。</div>}
  </div>;
}
