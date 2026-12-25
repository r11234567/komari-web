import { AgentStatus } from "@komari/proto/komari/browser/v1/browser_pb";
import type { AgentReport } from "@komari/proto/komari/report/v1/report_pb";
import type { Record as LiveRecord } from "../types/LiveData";

const sameStringArray = (left: string[], right: string[]) =>
  left.length === right.length &&
  left.every((value, index) => value === right[index]);

const sameGpuDetail = (left: LiveRecord, right: LiveRecord) => {
  const leftDevices = left.gpu?.detailed_info ?? [];
  const rightDevices = right.gpu?.detailed_info ?? [];
  if (leftDevices.length !== rightDevices.length) {
    return false;
  }
  return leftDevices.every((device, index) => {
    const other = rightDevices[index];
    if (!other) {
      return false;
    }
    return (
      device.name === other.name &&
      device.utilization === other.utilization &&
      device.memory_used === other.memory_used &&
      device.memory_total === other.memory_total &&
      device.temperature === other.temperature
    );
  });
};

const sameLiveRecord = (left: LiveRecord, right: LiveRecord) =>
  left.cpu.usage === right.cpu.usage &&
  left.ram.used === right.ram.used &&
  left.swap.used === right.swap.used &&
  left.load.load1 === right.load.load1 &&
  left.load.load5 === right.load.load5 &&
  left.load.load15 === right.load.load15 &&
  left.disk.used === right.disk.used &&
  left.network.up === right.network.up &&
  left.network.down === right.network.down &&
  left.network.totalUp === right.network.totalUp &&
  left.network.totalDown === right.network.totalDown &&
  left.connections.tcp === right.connections.tcp &&
  left.connections.udp === right.connections.udp &&
  left.gpu?.average_usage === right.gpu?.average_usage &&
  left.gpu?.count === right.gpu?.count &&
  sameGpuDetail(left, right) &&
  Boolean(left.gpu) === Boolean(right.gpu) &&
  left.uptime === right.uptime &&
  left.process === right.process &&
  left.message === right.message &&
  left.updated_at === right.updated_at;

export interface LiveStatusState {
  online: string[];
  data: Record<string, LiveRecord>;
}

export function applyAgentStatusUpdate(
  previous: LiveStatusState,
  agent: { agentId: string; status: AgentStatus },
  latestReport: AgentReport | undefined,
  toLiveRecord: (report?: AgentReport) => LiveRecord,
): { online: string[]; data: Record<string, LiveRecord>; changed: boolean } {
  const onlineSet = new Set(previous.online);
  if (agent.status === AgentStatus.UNSPECIFIED && !latestReport) {
    const hadOnline = onlineSet.delete(agent.agentId);
    const hadData = Object.prototype.hasOwnProperty.call(
      previous.data,
      agent.agentId,
    );
    if (!hadOnline && !hadData) {
      return { online: previous.online, data: previous.data, changed: false };
    }
    const nextOnline = hadOnline ? [...onlineSet] : previous.online;
    let nextData = previous.data;
    if (hadData) {
      nextData = { ...previous.data };
      delete nextData[agent.agentId];
    }
    return { online: nextOnline, data: nextData, changed: true };
  }

  if (agent.status === AgentStatus.ONLINE) {
    onlineSet.add(agent.agentId);
  } else {
    onlineSet.delete(agent.agentId);
  }
  const nextOnline = [...onlineSet];
  const nextRecord = toLiveRecord(latestReport);
  const oldRecord = previous.data[agent.agentId];
  const data =
    oldRecord && sameLiveRecord(oldRecord, nextRecord)
      ? previous.data
      : { ...previous.data, [agent.agentId]: nextRecord };
  const online = sameStringArray(previous.online, nextOnline)
    ? previous.online
    : nextOnline;
  const changed = data !== previous.data || online !== previous.online;
  return { online, data, changed };
}
