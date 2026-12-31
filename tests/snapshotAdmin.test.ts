import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement as h, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import * as cache from "../src/utils/adminCache.ts";
import * as sudo from "../src/utils/sudoState.ts";
import * as upgrades from "../src/utils/agentUpgradeSupport.ts";

const requireModule = createRequire(import.meta.url);
const { window } = new JSDOM("<body/>", { pretendToBeVisual: true });
Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });

const pass = (props: any) => props.children;
const empty = () => null;
const mocks: Record<string, any> = {
  "@/utils/adminCache": cache,
  "@/utils/sudoState": sudo,
  "@/utils/agentUpgradeSupport": upgrades,
  "react-i18next": { useTranslation: () => ({ t: (key: string) => key }) },
};

function component(path: string) {
  const file = new URL("../src/" + path + ".tsx", import.meta.url);
  const js = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const exports: Record<string, any> = {};
  new Function("exports", "require", js)(exports, (name: string) => mocks[name] ?? requireModule(name));
  return exports;
}

function fixture(t: test.TestContext) {
  const host = document.createElement("div");
  const root = createRoot(host);
  const before = globalThis.fetch;
  t.after(async () => {
    await act(async () => root.unmount());
    globalThis.fetch = before;
    sudo.clearSudo();
    sudo.setStrictFreshPolicy(null);
    cache.clearAdminCache();
  });
  return { host, root };
}

test("admin cache evicts least-recently used pages and expires old reads", (t) => {
  t.mock.method(Date, "now", () => 1000);
  for (let i = 0; i < 96; i++) cache.setAdminCache(String(i), i);
  assert.equal(cache.getAdminCache("0"), 0);
  cache.setAdminCache("next", 96);
  assert.equal(cache.getAdminCache("1"), undefined);
  assert.equal(cache.adminCacheUpdatedAt("0"), 1000);
  t.mock.restoreAll();
  assert.equal(cache.getAdminCache("0"), undefined);
  assert.equal(cache.adminCacheUpdatedAt("0"), undefined);
  cache.clearAdminCache();
});

for (const mode of ["early", "late", "502", "network", "guest"]) {
  test("session gate handles " + mode + " boot response", async (t) => {
    const { root, host } = fixture(t);
    const account = component("contexts/AccountContext");
    mocks["@/contexts/AccountContext"] = account;
    mocks["@/components/AccountLoadError"] = component("components/AccountLoadError");
    mocks["@/components/admin/AdminLoading"] = { RootRouteFallback: empty };
    mocks["@/utils/adminPreload"] = { preloadAdminRoute: empty };
    mocks["@/utils/loginRedirect"] = { adminLoginPath: () => "/login" };
    mocks["react-router-dom"] = { Navigate: () => "login", useLocation: () => ({ pathname: "/admin" }) };
    const gate = component("components/RequireAdminSession").default;
    const response = () => Response.json({ logged_in: true, uuid: "a",
      sudo_expires_at: new Date(Date.now() + 540000).toISOString(), sudo_strict_fresh: { actions: ["fresh"] } });
    const result = Promise.withResolvers<Response>();
    globalThis.fetch = () => result.promise;
    cache.setAdminCacheScope("other");
    cache.setAdminCache("old", 1);
    const pending = account.prefetchAccount();
    if (mode === "early") { result.resolve(response()); await pending; }
    await act(async () => root.render(h(StrictMode, null, h(gate, null, "admin"))));
    await act(async () => {
      if (mode === "network") result.reject(new TypeError("connection reset"));
      else if (mode === "502") result.resolve(new Response(null, { status: 502 }));
      else if (mode === "guest") result.resolve(Response.json({ logged_in: false }));
      else result.resolve(response());
      await pending;
    });
    if (mode === "guest") return assert.equal(host.textContent, "login");
    if (mode === "502" || mode === "network") {
      assert.match(host.textContent!, mode === "502" ? /snapshot.unavailable/ : /snapshot.network/);
      globalThis.fetch = async () => response();
      await act(async () => host.querySelector("button")!.click());
    }
    assert.equal(host.textContent, "admin");
    assert.equal(sudo.isSudoActive(), true);
    assert.deepEqual(sudo.getStrictFreshPolicy().actions, ["fresh"]);
    assert.equal(cache.getAdminCache("old"), undefined);
  });
}

const button = (p: any) => h("button", { disabled: p.disabled, onClick: p.onClick }, p.children);
const box = (p: any) => h("input", { type: "checkbox", checked: p.checked === true,
  "data-state": String(p.checked), onChange: (e: any) => p.onCheckedChange(e.target.checked) });

test("filtering, hidden selection, failed saves, successful order and clipboard rejection", async (t) => {
  const { root, host } = fixture(t);
  let dnd: any, search: any, targets: string[] = [];
  const errors: string[] = [];
  const posts: string[] = [];
  const nodes = ["A", "B", "C", "D"].map((uuid, weight) =>
    ({ uuid, name: (weight % 2 ? "west" : "east") + uuid, weight, ipv4: "192.0.2.1" }));
  const toast = { error: (key: string) => errors.push(key), success: () => assert.fail("false success") };
  Object.assign(mocks, {
    "@/api/connect/admin": { listAdminNodes: async () => [...nodes] },
    "@/components/admin/AgentUpgradeDialog": { BatchAgentUpgradeDialog: (p: any) => {
      targets = p.nodes.map((x: any) => x.uuid);
      return null;
    } },
    "@dnd-kit/core": { DndContext: (p: any) => { dnd = p; return p.children; }, useSensor: empty, useSensors: empty },
    "@dnd-kit/sortable": { SortableContext: pass, useSortable: () => ({}) },
    "@/components/ui/table": new Proxy({}, { get: () => pass }),
    "@radix-ui/themes": { Checkbox: box, Flex: pass, Text: pass, IconButton: button, Button: button,
      Dialog: { Root: empty }, Select: {}, Callout: { Root: pass, Text: pass },
      TextField: { Root: (p: any) => { search = p; return null; } } },
    "./NodeDetailView": { DetailView: (p: any) => h("span", null, p.node.uuid) },
    "./NodeActions": { ActionButtons: empty }, "@/components/TrafficUsageSummary": empty,
    "@/components/PriceTags": empty, "@/hooks/use-mobile": { useIsMobile: () => false },
    sonner: { toast }, "@/api/connect/client": {}, "@/utils/agentInstallCommand": {},
    "@/utils/clipboard": { writeClipboardText: async () => { throw new Error("denied"); } },
    "@/components/admin/AdminLoading": { AdminPageLoading: empty },
  });
  const context = component("contexts/NodeDetailsContext");
  mocks["@/contexts/NodeDetailsContext"] = context;
  mocks["./NodeTable"] = component("pages/admin/NodeTable");
  const page = component("pages/admin/index").default;
  globalThis.fetch = async (_, init) => {
    posts.push(String(init?.body));
    if (posts.length === 1) return new Response(null, { status: 500 });
    for (const node of nodes) node.weight = JSON.parse(posts[1])[node.uuid];
    return Response.json({});
  };
  await act(async () => root.render(h(context.NodeDetailsProvider, null, h(page))));
  const check = (i: number) => act(async () => host.querySelectorAll("input")[i].click());
  const filter = (value: string) => act(async () => search.onChange({ target: { value } }));
  const drag = () => act(async () => dnd.onDragEnd({ active: { id: "D" }, over: { id: "B" } }));
  const order = () => [...host.querySelectorAll("span")].map(x => x.textContent).join("");
  await check(1);
  await check(3);
  await filter("west");
  assert.equal(host.querySelector("input")!.checked, false);
  assert.match(host.textContent!, /snapshot.hidden/);
  await drag();
  assert.equal(posts.length, 0);
  await check(1);
  assert.equal(host.querySelector("input")!.dataset.state, "indeterminate");
  await check(0);
  assert.deepEqual(targets, ["A", "B", "C", "D"]);
  await check(0);
  assert.deepEqual(targets, ["A", "C"]);
  await filter("");
  await drag();
  assert.equal(order(), "ABCD");
  assert.deepEqual(errors, ["snapshot.orderFailed"]);
  await drag();
  await check(1);
  assert.equal(order(), "ADBC");
  await act(async () => host.querySelector<HTMLButtonElement>("button:has(svg)")!.click());
  assert.equal(errors.at(-1), "admin.nodeTable.addDialog.copyError");
});

test("batch review freezes targets, warns on rollback and keeps offline progress", async (t) => {
  const { root, host } = fixture(t);
  let open: (value: boolean) => void;
  const posts: any[] = [];
  const data = {
    latest_version: "1.3.0", release_times: { "1.3.0": "2026-12-27T01:00:00Z" },
    readiness: { a: { online: true, ready: true }, b: { online: false, ready: false } },
    intents: [{ agent_id: "b", nonce: "n", target_version: "1.3.0" }],
    statuses: { b: { nonce: "n", phase: "applying", message: "restarting B" } },
  };
  mocks["@radix-ui/themes"] = {
    Dialog: {
      Root: (p: any) => { if (!p.open) open = p.onOpenChange; return p.open ? p.children : null; },
      Content: pass, Trigger: empty, Description: pass, Title: pass, Close: empty,
    },
    Flex: pass, Text: pass, Badge: pass, Button: button, TextField: { Root: empty },
    Callout: { Root: pass, Text: pass },
  };
  mocks.sonner = { toast: { success: empty, error: (message: string) => assert.fail(message) } };
  globalThis.fetch = async (_, init) => {
    if (init?.method === "POST") posts.push(JSON.parse(String(init.body)));
    return Response.json({ data });
  };
  const { BatchAgentUpgradeDialog } = component("components/admin/AgentUpgradeDialog");
  const nodes = ["a", "b"].map(uuid => ({ uuid, name: "node-" + uuid, version: "Snapshot-2612291200" }));
  await act(async () => root.render(h(BatchAgentUpgradeDialog, { nodes })));
  await act(async () => open(true));
  const getButton = (text: string) => [...host.querySelectorAll("button")].find(b => b.textContent === text)!;
  assert.match(host.textContent!, /restarting B/);
  await act(async () => getButton("snapshot.review").click());
  assert.match(host.textContent!, /snapshot.rollback/);
  assert.match(host.textContent!, /node-a/);
  assert.equal(posts.length, 0);
  assert.equal(upgrades.upgradeVersionDate(nodes[0].version)?.toISOString(), "2026-12-29T12:00:00.000Z");
  assert.equal(upgrades.upgradeVersionDate("1.3.0", data.release_times)?.toISOString(), "2026-12-27T01:00:00.000Z");
  await act(async () => getButton("snapshot.switch").click());
  assert.deepEqual(posts, [{ agent_ids: ["a"], target_version: "1.3.0" }]);
  await act(async () => getButton("snapshot.review").click());
  await act(async () => root.render(h(BatchAgentUpgradeDialog, { nodes: nodes.slice(1) })));
  assert.equal(getButton("snapshot.switch").disabled, true);
  assert.match(host.textContent!, /snapshot.changed/);
});
