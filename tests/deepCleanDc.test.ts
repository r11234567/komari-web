import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function transpileTSX(relPath: string): string {
  return ts.transpileModule(
    readFileSync(new URL(relPath, import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
}

type EffectEntry = {
  deps?: unknown[];
  cleanup?: () => void;
  fn: () => void | (() => void);
};

function createHookHarness() {
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const memos: Array<{ deps?: unknown[]; value: unknown }> = [];
  const callbacks: Array<{ deps?: unknown[]; fn: unknown }> = [];
  const effects: EffectEntry[] = [];
  let stateIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
  let cbIdx = 0;
  let effIdx = 0;
  let pendingEffects: Array<{ idx: number; fn: () => void | (() => void) }> = [];
  let lastRender: unknown = null;

  const sameDeps = (a?: unknown[], b?: unknown[]) => {
    if (!a || !b || a.length !== b.length) return false;
    return a.every((v, i) => Object.is(v, b[i]));
  };

  const React = {
    createElement(type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) {
      return { type, props: props ?? {}, children };
    },
    Fragment: Symbol("Fragment"),
    createContext(defaultValue: unknown) {
      return {
        Provider: Symbol("Provider"),
        _defaultValue: defaultValue,
      };
    },
    useContext(ctx: { _defaultValue: unknown }) {
      return ctx._defaultValue;
    },
    useState(initial: unknown) {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof initial === "function" ? (initial as () => unknown)() : initial;
      }
      const setter = (val: unknown) => {
        states[idx] = typeof val === "function" ? (val as (prev: unknown) => unknown)(states[idx]) : val;
      };
      return [states[idx], setter];
    },
    useRef(initial: unknown) {
      const idx = refIdx++;
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
      return refs[idx];
    },
    useMemo(factory: () => unknown, deps?: unknown[]) {
      const idx = memoIdx++;
      if (!memos[idx] || !sameDeps(memos[idx].deps, deps)) {
        memos[idx] = { deps, value: factory() };
      }
      return memos[idx].value;
    },
    useCallback(fn: unknown, deps?: unknown[]) {
      const idx = cbIdx++;
      if (!callbacks[idx] || !sameDeps(callbacks[idx].deps, deps)) {
        callbacks[idx] = { deps, fn };
      }
      return callbacks[idx].fn;
    },
    useEffect(fn: () => void | (() => void), deps?: unknown[]) {
      const idx = effIdx++;
      const prev = effects[idx];
      if (!prev || !sameDeps(prev.deps, deps)) {
        effects[idx] = { deps, cleanup: prev?.cleanup, fn };
        pendingEffects.push({ idx, fn });
      }
    },
  };

  function render(Component: (props: Record<string, unknown>) => unknown, props: Record<string, unknown> = {}) {
    stateIdx = 0;
    refIdx = 0;
    memoIdx = 0;
    cbIdx = 0;
    effIdx = 0;
    pendingEffects = [];
    lastRender = Component(props);
    for (const item of pendingEffects) {
      effects[item.idx].cleanup?.();
      const cleanup = item.fn();
      effects[item.idx].cleanup = typeof cleanup === "function" ? cleanup : undefined;
    }
    return lastRender as { props: { value: Record<string, any> } };
  }

  function unmount() {
    for (const entry of effects) {
      entry?.cleanup?.();
      if (entry) entry.cleanup = undefined;
    }
  }

  return { React, render, unmount, states };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function loadProviderModule(
  relPath: string,
  React: unknown,
  fetchImpl: (...args: unknown[]) => Promise<Response>,
) {
  const code = transpileTSX(relPath);
  const exports: Record<string, any> = {};
  const silentConsole = { ...console, error() {} };
  const stableT = (k: string) => k;
  vm.runInNewContext(code, {
    exports,
    fetch: fetchImpl,
    console: silentConsole,
    Promise,
    Error,
    Array,
    String,
    Object,
    require(name: string) {
      if (name === "react") return { __esModule: true, default: React, ...React as object };
      if (name === "react-i18next") return { useTranslation: () => ({ t: stableT }) };
      if (name === "@/utils/adminCache") return { getAdminCache: () => undefined, setAdminCache: () => {}, clearAdminCache: () => {} };
      throw new Error(`Unexpected import ${name}`);
    },
  });
  return exports;
}

function collectNodes(node: any, out: any[] = []): any[] {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectNodes(item, out);
    }
    return out;
  }
  out.push(node);
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      collectNodes(child, out);
    }
  }
  return out;
}

test("DC-06: OfflineNotificationProvider ignores stale responses and unmounted writes", async () => {
  const queue = [createDeferred<Response>(), createDeferred<Response>()];
  let calls = 0;
  const harness = createHookHarness();
  const mod = loadProviderModule("../src/contexts/NotificationContext.tsx", harness.React, () => queue[calls++].promise);
  const Provider = mod.OfflineNotificationProvider;

  // Mount triggers request #1
  let tree = harness.render(Provider, { children: null });
  // Trigger request #2 before request #1 settles
  const p2 = tree.props.value.refresh();

  // Request #2 settles FIRST with newer data
  queue[1].resolve(Response.json({ data: [{ client: "new" }] }, { status: 200 }));
  await p2;
  tree = harness.render(Provider, { children: null });
  assert.deepEqual(tree.props.value.offlineNotification, [{ client: "new" }]);

  // Request #1 settles LATE with stale data — must be ignored
  queue[0].resolve(Response.json({ data: [{ client: "stale" }] }, { status: 200 }));
  await new Promise((r) => setImmediate(r));
  tree = harness.render(Provider, { children: null });
  assert.deepEqual(tree.props.value.offlineNotification, [{ client: "new" }]);

  // Non-JSON error response produces clean Error, not SyntaxError
  queue.push(createDeferred<Response>());
  const p3 = tree.props.value.refresh();
  queue[2].resolve(new Response("<html>502</html>", { status: 502 }));
  await p3;
  tree = harness.render(Provider, { children: null });
  assert.ok(tree.props.value.error instanceof Error);
  assert.ok(!(tree.props.value.error instanceof SyntaxError));

  // Unmount before request #4 resolves — must not overwrite state
  queue.push(createDeferred<Response>());
  const p4 = tree.props.value.refresh();
  harness.unmount();
  queue[3].resolve(Response.json({ data: [{ client: "after-unmount" }] }, { status: 200 }));
  await p4;
  tree = harness.render(Provider, { children: null });
  assert.deepEqual(tree.props.value.offlineNotification, [{ client: "new" }]);
});

test("DC-06: TrafficReportNotificationProvider ignores stale responses and unmounted writes", async () => {
  const queue = [createDeferred<Response>(), createDeferred<Response>()];
  let calls = 0;
  const harness = createHookHarness();
  const mod = loadProviderModule("../src/contexts/TrafficReportContext.tsx", harness.React, () => queue[calls++].promise);
  const Provider = mod.TrafficReportNotificationProvider;

  let tree = harness.render(Provider, { children: null });
  const p2 = tree.props.value.refresh();

  queue[1].resolve(Response.json({ data: [{ client: "fresh" }] }, { status: 200 }));
  await p2;
  tree = harness.render(Provider, { children: null });
  assert.deepEqual(tree.props.value.trafficReportNotification, [{ client: "fresh" }]);

  // Stale failure must not clobber fresh state or set error
  queue[0].resolve(new Response("<html>500</html>", { status: 500 }));
  await new Promise((r) => setImmediate(r));
  tree = harness.render(Provider, { children: null });
  assert.deepEqual(tree.props.value.trafficReportNotification, [{ client: "fresh" }]);
  assert.equal(tree.props.value.error, null);

  // Unmount before request #3 resolves — must not overwrite state
  queue.push(createDeferred<Response>());
  const p3 = tree.props.value.refresh();
  harness.unmount();
  queue[2].resolve(Response.json({ data: [{ client: "after-unmount" }] }, { status: 200 }));
  await p3;
  tree = harness.render(Provider, { children: null });
  assert.deepEqual(tree.props.value.trafficReportNotification, [{ client: "fresh" }]);
});

test("DC-02 frontend: ServerView rejects removing the last client from a non-default_on ping task", () => {
  const toastErrors: string[] = [];
  const updatedPayloads: unknown[] = [];
  const harness = createHookHarness();
  const code = transpileTSX("../src/pages/admin/pingTask_Server.tsx");
  const exports: Record<string, any> = {};
  const passthrough = (name: string) => {
    const Comp = (props: any) => harness.React.createElement(name, props, ...(Array.isArray(props?.children) ? props.children : props?.children ? [props.children] : []));
    (Comp as any).displayName = name;
    return Comp;
  };
  vm.runInNewContext(code, {
    exports,
    Set,
    Array,
    String,
    require(name: string) {
      if (name === "react") return { __esModule: true, default: harness.React, ...harness.React };
      if (name === "react-i18next") return { useTranslation: () => ({ t: (k: string) => k }) };
      if (name === "sonner") return { toast: { error: (m: string) => toastErrors.push(m), success: () => {} } };
      if (name === "lucide-react") return { MoreHorizontal: passthrough("MoreHorizontal") };
      if (name === "@/api/connect/ping") return { updatePingTasks: async (p: unknown) => { updatedPayloads.push(p); } };
      if (name === "@/contexts/NodeDetailsContext") return { useNodeDetails: () => ({ nodeDetail: [{ uuid: "node-1", name: "N1", weight: 0 }] }) };
      if (name === "@/contexts/PingTaskContext") return { usePingTask: () => ({ refresh: () => {} }) };
      if (name === "@/components/Selector") return { Selector: passthrough("Selector") };
      if (name === "@/components/ui/table") return { Table: passthrough("Table"), TableBody: passthrough("TableBody"), TableCell: passthrough("TableCell"), TableHead: passthrough("TableHead"), TableHeader: passthrough("TableHeader"), TableRow: passthrough("TableRow") };
      if (name === "@radix-ui/themes") {
        return {
          Button: passthrough("Button"),
          Flex: passthrough("Flex"),
          IconButton: passthrough("IconButton"),
          Dialog: {
            Root: passthrough("DialogRoot"),
            Trigger: passthrough("DialogTrigger"),
            Content: passthrough("DialogContent"),
            Title: passthrough("DialogTitle"),
            Close: passthrough("DialogClose"),
          },
        };
      }
      throw new Error(`Unexpected import ${name}`);
    },
  });

  const pingTasks = [{ id: 7, name: "Manual", type: "icmp", target: "1.1.1.1", default_on: false, clients: ["node-1"], interval: 60 }];
  const serverViewTree = harness.render(exports.ServerView, { pingTasks });
  const serverRowNode = collectNodes(serverViewTree).find((n) => typeof n.type === "function" && !n.type.displayName);
  assert.ok(serverRowNode);

  let rowTree = harness.render(serverRowNode.type, serverRowNode.props);
  const selectorNode = collectNodes(rowTree).find((n) => n.type?.displayName === "Selector");
  assert.ok(selectorNode);

  // Deselect node-1 so manual task has zero clients
  selectorNode.props.onChange([]);
  rowTree = harness.render(serverRowNode.type, serverRowNode.props);
  const saveButton = collectNodes(rowTree).find((n) => n.type?.displayName === "Button" && n.props.onClick && n.children?.includes("common.save"));
  assert.ok(saveButton);

  saveButton.props.onClick();
  assert.equal(updatedPayloads.length, 0);
  assert.deepEqual(toastErrors, ["ping.default_on_description"]);
});

test("DC-07: BillingNodeDialog rejects Infinity price, invalid billingCycle, and non-JSON responses", async () => {
  const toastErrors: string[] = [];
  const fetchCalls: unknown[] = [];
  let nextFetchResponse: () => Response = () => new Response("<html>502 Bad Gateway</html>", { status: 502 });

  const harness = createHookHarness();
  const code = transpileTSX("../src/pages/admin/NodeBillingButton.tsx");
  const exports: Record<string, any> = {};
  const passthrough = (name: string) => (props: any) =>
    harness.React.createElement(name, props, ...(Array.isArray(props?.children) ? props.children : props?.children ? [props.children] : []));

  class FakeFormData {
    private values: Map<string, string>;
    constructor(form: { values: Record<string, string> }) {
      this.values = new Map(Object.entries(form.values));
    }
    get(key: string) {
      return this.values.get(key) ?? null;
    }
  }

  vm.runInNewContext(code, {
    exports,
    FormData: FakeFormData,
    AbortController,
    Number,
    Error,
    String,
    Object,
    JSON,
    fetch: async (url: string, init: unknown) => {
      fetchCalls.push({ url, init });
      return nextFetchResponse();
    },
    require(name: string) {
      if (name === "react") {
        return {
          __esModule: true,
          default: harness.React,
          ...harness.React,
        };
      }
      if (name === "react-i18next") return { useTranslation: () => ({ t: (k: string, d?: string) => d || k }) };
      if (name === "sonner") return { toast: { error: (m: string) => toastErrors.push(m), success: () => {} } };
      if (name === "lucide-react") return { CircleDollarSign: passthrough("CircleDollarSign") };
      if (name === "@/components/ui/tips") return { __esModule: true, default: passthrough("Tips") };
      if (name === "@/components/admin/SettingCard") return { SettingCardSwitch: passthrough("SettingCardSwitch") };
      if (name === "@/components/ui/select-or-input") return { SelectOrInput: passthrough("SelectOrInput") };
      if (name === "@/contexts/NodeDetailsContext") return { useNodeDetails: () => ({ refresh: () => {} }) };
      if (name === "@/utils/billing") {
        return {
          billingRequest: async () => ({ expiry_local_datetime: "", expiry_timezone: "UTC" }),
          expiryEditPayload: () => ({}),
          resetBillingCache: () => {},
        };
      }
      if (name === "@radix-ui/themes") {
        return {
          Flex: passthrough("Flex"),
          TextField: { Root: passthrough("TextField") },
          Button: passthrough("Button"),
          Text: passthrough("Text"),
          IconButton: passthrough("IconButton"),
          Callout: { Root: passthrough("CalloutRoot"), Text: passthrough("CalloutText") },
          Dialog: {
            Root: passthrough("DialogRoot"),
            Content: passthrough("DialogContent"),
            Title: passthrough("DialogTitle"),
          },
        };
      }
      throw new Error(`Unexpected import ${name}`);
    },
  });

  const node = { uuid: "u-1", price: 10, billing_cycle: 30, currency: "$", auto_renewal: false };
  const props = { node, open: true, onOpenChange: () => {} };
  let tree = harness.render(exports.BillingNodeDialog, props);
  // Wait for policy promise to settle
  await new Promise((r) => setImmediate(r));
  tree = harness.render(exports.BillingNodeDialog, props);
  const formNode = collectNodes(tree).find((n) => n.type === "form");
  assert.ok(formNode);

  // 1. Infinity price rejected without calling fetch
  await formNode.props.onSubmit({ preventDefault() {}, target: { values: { price: "Infinity", billingCycle: "30", currency: "$" } } });
  assert.equal(fetchCalls.length, 0);
  assert.equal(toastErrors.at(-1), "admin.nodeTable.invalidPrice");

  // 2. Non-integer billingCycle rejected without calling fetch
  await formNode.props.onSubmit({ preventDefault() {}, target: { values: { price: "10", billingCycle: "30.5", currency: "$" } } });
  assert.equal(fetchCalls.length, 0);
  assert.ok(toastErrors.at(-1)?.includes("计费周期"));

  // 3. Negative billingCycle != -1 rejected
  await formNode.props.onSubmit({ preventDefault() {}, target: { values: { price: "10", billingCycle: "-2", currency: "$" } } });
  assert.equal(fetchCalls.length, 0);

  // 4. 502 HTML error body handled cleanly (no SyntaxError)
  nextFetchResponse = () => new Response("<html>502 Bad Gateway</html>", { status: 502 });
  await formNode.props.onSubmit({ preventDefault() {}, target: { values: { price: "10", billingCycle: "30", currency: "$" } } });
  assert.equal(fetchCalls.length, 1);
  assert.ok(toastErrors.at(-1)?.includes("HTTP 502"));
  assert.ok(!toastErrors.at(-1)?.includes("SyntaxError"));
});

test("FI-03: load notification page preserves threshold=0 and empty name on inline client edit and dialog edit", async () => {
  const fetchBodies: Array<{ url: string; body: any }> = [];
  const harness = createHookHarness();
  const code = transpileTSX("../src/pages/admin/notification/load.tsx");
  const exports: Record<string, any> = {};
  const passthrough = (name: string) => {
    const Comp = (props: any) =>
      harness.React.createElement(name, props, ...(Array.isArray(props?.children) ? props.children : props?.children ? [props.children] : []));
    (Comp as any).displayName = name;
    return Comp;
  };
  const zeroAlert = {
    id: 42,
    name: "ZeroRule",
    metric: "cpu",
    threshold: 0,
    ratio: 0.5,
    clients: ["c1"],
    interval: 10,
  };
  vm.runInNewContext(code, {
    exports,
    JSON,
    Number,
    Error,
    String,
    Array,
    Object,
    parseFloat,
    parseInt,
    fetch: async (url: string, init: { body?: string }) => {
      fetchBodies.push({ url, body: init?.body ? JSON.parse(init.body) : null });
      return Response.json({ status: "success", data: null }, { status: 200 });
    },
    require(name: string) {
      if (name === "react") return { __esModule: true, default: harness.React, ...harness.React };
      if (name === "react-i18next") return { useTranslation: () => ({ t: (k: string, d?: string) => d || k }) };
      if (name === "sonner") return { toast: { error: () => {}, success: () => {} } };
      if (name === "lucide-react") return { MoreHorizontal: passthrough("MoreHorizontal"), Pencil: passthrough("Pencil"), Trash: passthrough("Trash") };
      if (name === "@/components/loading") return { __esModule: true, default: passthrough("Loading") };
      if (name === "@/components/admin/AdminLoading") return { AdminPageLoading: passthrough("AdminPageLoading") };
      if (name === "@/components/NodeSelectorDialog") return { __esModule: true, default: passthrough("NodeSelectorDialog") };
      if (name === "@/components/ui/table") {
        return {
          Table: passthrough("Table"),
          TableBody: passthrough("TableBody"),
          TableCell: passthrough("TableCell"),
          TableHead: passthrough("TableHead"),
          TableHeader: passthrough("TableHeader"),
          TableRow: passthrough("TableRow"),
        };
      }
      if (name === "@/contexts/LoadAlertContext") {
        return {
          LoadAlertProvider: passthrough("LoadAlertProvider"),
          useLoadAlert: () => ({ loadAlerts: [zeroAlert], isLoading: false, error: null, refresh: () => {} }),
        };
      }
      if (name === "@/contexts/NodeDetailsContext") {
        return {
          NodeDetailsProvider: passthrough("NodeDetailsProvider"),
          useNodeDetails: () => ({ nodeDetail: [{ uuid: "c1", name: "C1" }, { uuid: "c2", name: "C2" }], isLoading: false, error: null, refresh: () => {} }),
        };
      }
      if (name === "@radix-ui/themes") {
        return {
          Button: passthrough("Button"),
          Callout: { Root: passthrough("CalloutRoot"), Text: passthrough("CalloutText") },
          Dialog: {
            Root: passthrough("DialogRoot"),
            Trigger: passthrough("DialogTrigger"),
            Content: passthrough("DialogContent"),
            Title: passthrough("DialogTitle"),
            Close: passthrough("DialogClose"),
          },
          Flex: passthrough("Flex"),
          IconButton: passthrough("IconButton"),
          Select: {
            Root: passthrough("SelectRoot"),
            Trigger: passthrough("SelectTrigger"),
            Content: passthrough("SelectContent"),
            Item: passthrough("SelectItem"),
          },
          TextField: { Root: passthrough("TextField") },
        };
      }
      throw new Error(`Unexpected import ${name}`);
    },
  });

  const pageTree = harness.render(exports.default, {});
  const innerNode = collectNodes(pageTree).find((n) => typeof n.type === "function" && !n.type.displayName);
  assert.ok(innerNode);

  const innerHarness = createHookHarness();
  const innerTree = innerHarness.render(innerNode.type, innerNode.props);
  const rowNode = collectNodes(innerTree).find((n) => typeof n.type === "function" && !n.type.displayName && n.props?.alert?.id === 42);
  assert.ok(rowNode);

  // 1. Initial row state & inline NodeSelectorDialog change preserves threshold=0
  const rowHarness = createHookHarness();
  let rowTree = rowHarness.render(rowNode.type, rowNode.props);
  const inlineSelector = collectNodes(rowTree).find((n) => n.type?.displayName === "NodeSelectorDialog");
  assert.ok(inlineSelector);
  inlineSelector.props.onChange(["c1", "c2"]);
  await new Promise((r) => setImmediate(r));
  assert.equal(fetchBodies.length, 1);
  assert.equal(fetchBodies[0].url, "/api/admin/notification/load/edit");
  assert.equal(fetchBodies[0].body.notifications[0].threshold, 0);
  assert.equal(fetchBodies[0].body.notifications[0].ratio, 0.5);
  assert.equal(fetchBodies[0].body.notifications[0].interval, 10);
  assert.deepEqual(fetchBodies[0].body.notifications[0].clients, ["c1", "c2"]);

  // 2. Opening edit dialog and submitting preserves threshold=0
  rowTree = rowHarness.render(rowNode.type, rowNode.props);
  const editDialog = collectNodes(rowTree).find((n) => n.type?.displayName === "DialogRoot");
  assert.ok(editDialog);
  editDialog.props.onOpenChange(true);
  rowTree = rowHarness.render(rowNode.type, rowNode.props);
  const editForm = collectNodes(rowTree).find((n) => n.type === "form");
  assert.ok(editForm);
  editForm.props.onSubmit({ preventDefault() {} });
  await new Promise((r) => setImmediate(r));
  assert.equal(fetchBodies.length, 2);
  assert.equal(fetchBodies[1].body.notifications[0].threshold, 0);
});

test("FI-05: GeneralNotification strictly validates expire_notification_lead_days and traffic_limit_percentage", async () => {
  const savedPayloads: Array<Record<string, unknown>> = [];
  const toastErrors: string[] = [];
  const harness = createHookHarness();
  const code = transpileTSX("../src/pages/admin/notification/general.tsx");
  const exports: Record<string, any> = {};
  const passthrough = (name: string) => {
    const Comp = (props: any) =>
      harness.React.createElement(name, props, ...(Array.isArray(props?.children) ? props.children : props?.children ? [props.children] : []));
    (Comp as any).displayName = name;
    return Comp;
  };
  vm.runInNewContext(code, {
    exports,
    React: harness.React,
    Number,
    String,
    Array,
    Object,
    require(name: string) {
      if (name === "react") return { __esModule: true, default: harness.React, ...harness.React };
      if (name === "react-i18next") return { useTranslation: () => ({ t: (k: string) => k }) };
      if (name === "sonner") return { toast: { error: (m: string) => toastErrors.push(m), success: () => {} } };
      if (name === "@radix-ui/themes") return { Flex: passthrough("Flex"), Text: passthrough("Text") };
      if (name === "@/components/loading") return { __esModule: true, default: passthrough("Loading") };
      if (name === "@/components/admin/AdminLoading") return { AdminPageLoading: passthrough("AdminPageLoading") };
      if (name === "@/components/admin/SettingCard") {
        return {
          SettingCardLabel: passthrough("SettingCardLabel"),
          SettingCardShortTextInput: passthrough("SettingCardShortTextInput"),
          SettingCardSwitch: passthrough("SettingCardSwitch"),
        };
      }
      if (name === "@/lib/api") {
        return {
          updateSettingsWithToast: async (payload: Record<string, unknown>) => {
            savedPayloads.push(payload);
          },
          useSettings: () => ({
            settings: {
              expire_notification_enabled: true,
              expire_notification_lead_days: 7,
              login_notification: true,
              traffic_limit_percentage: 80,
            },
            loading: false,
            error: null,
          }),
        };
      }
      throw new Error(`Unexpected import ${name}`);
    },
  });

  const pageTree = harness.render(exports.default, {});
  const innerNode = collectNodes(pageTree).find((n) => typeof n.type === "function" && !n.type.displayName);
  assert.ok(innerNode);

  const innerTree = harness.render(innerNode.type, innerNode.props);
  const inputs = collectNodes(innerTree).filter((n) => n.type?.displayName === "SettingCardShortTextInput");
  assert.equal(inputs.length, 2);
  const [expireInput, trafficInput] = inputs;

  // Invalid expire_notification_lead_days values
  for (const bad of ["Infinity", "-1", "1.5", "", "abc"]) {
    const beforeErrors = toastErrors.length;
    await expireInput.props.OnSave(bad);
    assert.equal(savedPayloads.length, 0, `expire=${bad} must be rejected`);
    assert.equal(toastErrors.length, beforeErrors + 1, `expire=${bad} must toast error`);
  }

  // Invalid traffic_limit_percentage values
  for (const bad of ["-50", "abc", "Infinity", "101", ""]) {
    const beforeErrors = toastErrors.length;
    await trafficInput.props.OnSave(bad);
    assert.equal(savedPayloads.length, 0, `traffic=${bad} must be rejected`);
    assert.equal(toastErrors.length, beforeErrors + 1, `traffic=${bad} must toast error`);
  }

  // Valid values
  await expireInput.props.OnSave("0");
  await expireInput.props.OnSave("7");
  await trafficInput.props.OnSave("0");
  await trafficInput.props.OnSave("80.5");
  await trafficInput.props.OnSave("100");
  assert.deepEqual(JSON.parse(JSON.stringify(savedPayloads)), [
    { expire_notification_lead_days: 0 },
    { expire_notification_lead_days: 7 },
    { traffic_limit_percentage: 0 },
    { traffic_limit_percentage: 80.5 },
    { traffic_limit_percentage: 100 },
  ]);
});

test("FI-11: ThemeManaged aborts stale manifest fetch and prevents out-of-order overwrite", async () => {
  const requests: Array<{ url: string; signal?: AbortSignal; deferred: ReturnType<typeof createDeferred<Response>> }> = [];
  let activeTheme = "theme-alpha";
  const harness = createHookHarness();
  const code = transpileTSX("../src/pages/admin/theme_managed.tsx");
  const exports: Record<string, any> = {};
  const passthrough = (name: string) => {
    const Comp = (props: any) =>
      harness.React.createElement(name, props, ...(Array.isArray(props?.children) ? props.children : props?.children ? [props.children] : []));
    (Comp as any).displayName = name;
    return Comp;
  };
  const stableT = (k: string) => k;
  const stableSettings = {};
  vm.runInNewContext(code, {
    exports,
    AbortController,
    DOMException,
    Array,
    Object,
    String,
    Error,
    console: { ...console, log() {} },
    encodeURIComponent,
    fetch: (url: string, init?: { signal?: AbortSignal }) => {
      const deferred = createDeferred<Response>();
      requests.push({ url, signal: init?.signal, deferred });
      return deferred.promise;
    },
    require(name: string) {
      if (name === "react") return { __esModule: true, default: harness.React, ...harness.React };
      if (name === "react-i18next") return { useTranslation: () => ({ t: stableT, i18n: { resolvedLanguage: "en", language: "en" } }) };
      if (name === "sonner") return { toast: { error: () => {}, success: () => {} } };
      if (name === "@/components/loading") return { __esModule: true, default: passthrough("Loading") };
      if (name === "@/components/admin/AdminLoading") return { AdminPageLoading: passthrough("AdminPageLoading") };
      if (name === "@/components/admin/ConfigFormTabs") return { __esModule: true, default: passthrough("ConfigFormTabs") };
      if (name === "@/contexts/PublicInfoContext") {
        return { usePublicInfo: () => ({ publicInfo: { theme: activeTheme, theme_settings: stableSettings }, refresh: () => {} }) };
      }
      if (name === "@/utils/i18nText") return { resolveI18nText: (v: unknown) => String(v ?? "") };
      if (name === "@/utils/themeConfiguration") {
        return {
          THEME_CONFIGURATION_MANAGED: "managed",
          adminThemeManifestPath: (t: string) => `/api/admin/theme/manifest?theme=${t}`,
          getThemeConfigurationType: (cfg: any) => cfg?.type,
          normalizeThemeManifest: (raw: any) => raw,
        };
      }
      if (name === "@radix-ui/themes") {
        return {
          Flex: passthrough("Flex"),
          Heading: passthrough("Heading"),
          Button: passthrough("Button"),
          Callout: { Root: passthrough("CalloutRoot"), Text: passthrough("CalloutText") },
        };
      }
      throw new Error(`Unexpected import ${name}`);
    },
  });

  // 1. Mount with theme-alpha
  harness.render(exports.default, {});
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/admin/theme/manifest?theme=theme-alpha");

  // 2. Switch to theme-beta before alpha resolves -> alpha signal must abort
  activeTheme = "theme-beta";
  harness.render(exports.default, {});
  assert.equal(requests.length, 2);
  assert.equal(requests[0].signal?.aborted, true);
  assert.equal(requests[1].url, "/api/admin/theme/manifest?theme=theme-beta");

  // 3. Beta resolves FIRST
  requests[1].deferred.resolve(Response.json({
    configuration: {
      type: "managed",
      data: [{ name: "Beta Title", key: "beta_title", type: "string", default: "BETA_DEFAULT" }],
    },
  }));
  await new Promise((r) => setImmediate(r));
  let tree = harness.render(exports.default, {});
  let form = collectNodes(tree).find((n) => n.type?.displayName === "ConfigFormTabs");
  assert.ok(form);
  assert.equal(form.props.items[0].key, "beta_title");
  assert.equal(form.props.values.beta_title, "BETA_DEFAULT");

  // 4. Stale alpha resolves LATE -> must NOT overwrite beta state
  requests[0].deferred.resolve(Response.json({
    configuration: {
      type: "managed",
      data: [{ name: "STALE_ALPHA_FIELD", key: "alpha_title", type: "string", default: "ALPHA_DEFAULT" }],
    },
  }));
  await new Promise((r) => setImmediate(r));
  tree = harness.render(exports.default, {});
  form = collectNodes(tree).find((n) => n.type?.displayName === "ConfigFormTabs");
  assert.ok(form);
  assert.equal(form.props.items[0].key, "beta_title");
  assert.equal(form.props.values.beta_title, "BETA_DEFAULT");

  // 5. Unmount aborts any new in-flight request
  activeTheme = "theme-gamma";
  harness.render(exports.default, {});
  assert.equal(requests.length, 3);
  harness.unmount();
  assert.equal(requests[2].signal?.aborted, true);
});
