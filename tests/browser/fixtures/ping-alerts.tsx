import { create } from "@bufbuild/protobuf";
import { ListPingTasksResponseSchema } from "@komari/proto/komari/admin/v1/ping_pb";
import { ListAgentsResponseSchema } from "@komari/proto/komari/browser/v1/browser_pb";
import { Theme } from "@radix-ui/themes";
import i18next from "i18next";
import { createRoot } from "react-dom/client";
import { initReactI18next } from "react-i18next";
import { BrowserRouter } from "react-router-dom";
import { Toaster } from "sonner";
import { connectClients } from "@/api/connect/client";
import en from "@/i18n/locales/en.json";
import PingAlerts from "@/pages/admin/notification/ping_loss";
import "@radix-ui/themes/styles.css";
import "@/global.css";

connectClients.agentLifecycleClient.listAgents = async () =>
  create(ListAgentsResponseSchema, { agents: [
    { agentId: "a", name: "Node A" },
    { agentId: "b", name: "Node B" },
  ] });
connectClients.pingTask.listPingTasks = async () =>
  create(ListPingTasksResponseSchema, { tasks: [{
    id: 9007199254740993n, name: "DNS", target: "probe.example", clients: ["a", "b"],
  }] });

void i18next.use(initReactI18next).init({
  lng: "en", resources: { en: { translation: en } },
}).then(() => {
  createRoot(document.getElementById("root")!).render(
    <Theme><BrowserRouter><PingAlerts /><Toaster /></BrowserRouter></Theme>,
  );
});
