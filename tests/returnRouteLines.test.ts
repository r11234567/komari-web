import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(
  new URL("../src/pages/admin/returnRoute.tsx", import.meta.url),
  "utf8",
);

test("联通线路选择使用 CUG 名称且不再暴露独立 10099", () => {
  assert.match(
    source,
    /unicom:\s*\["CUG VIP",\s*"CUG 优化",\s*"9929",\s*"4837"\]/,
  );
  assert.doesNotMatch(source, /unicom:\s*\[[^\]]*"10099"/);
});

test("默认规则提供 SoftBank、IIJ 和 Lumen 回程线路", () => {
  assert.match(source, /const internationalLineOptions = \["SoftBank", "IIJ", "Lumen"\]/);
  assert.match(source, /softbank: "SoftBank（AS17676）"/);
  assert.match(source, /iij: "IIJ（AS2497）"/);
  assert.match(source, /lumen: "Lumen（AS3356）"/);
});

test("持续切线只有显式开启逐次报警才重复通知", () => {
  assert.match(source, /notify_repeated: false/);
  assert.match(source, /t\("return_route\.notify_repeated"\)/);
  assert.doesNotMatch(source, /切线通知冷却时间（秒）/);
});

test("编辑表单只在打开弹窗时读取任务数据", () => {
  assert.match(
    source,
    /const handleOpenChange = \(nextOpen: boolean\) => \{\s*if \(saving \|\| submitInFlightRef\.current\) return;\s*if \(nextOpen\) \{\s*setForm\(toTaskForm\(task\)\);\s*setSelectedClients\(task\?\.client \? \[task\.client\] : \[\]\);\s*\}\s*setOpen\(nextOpen\);\s*\};/,
  );
  assert.doesNotMatch(
    source,
    /useEffect\(\(\) => setForm\(toTaskForm\(task\)\), \[task, open\]\)/,
  );
});

test("新建任务使用原选择框外观进行节点多选", () => {
  assert.match(source, /const \[selectedClients, setSelectedClients\] = useState<string\[]>/);
  assert.match(source, /function MultiNodeSelect/);
  assert.match(source, /rt-reset rt-SelectTrigger rt-r-size-2 rt-variant-surface w-full/);
  assert.match(source, /padding: 4,[\s\S]*rounded-md px-2 py-2/);
  assert.match(source, /aria-hidden="true"[\s\S]*\{checked \? <Check size=\{16\} strokeWidth=\{2\.5\} \/> : null\}/);
  assert.match(source, /role="listbox"[\s\S]*aria-multiselectable="true"/);
  assert.match(source, /role="option"[\s\S]*aria-selected=\{checked\}/);
  assert.match(source, /hover:bg-\[var\(--accent-9\)\][\s\S]*focus-visible:bg-\[var\(--accent-9\)\]/);
  assert.doesNotMatch(source, /data-\[state=checked\]:(?:bg|text)-/);
  assert.match(source, /ref=\{listboxRef\}[\s\S]*tabIndex=\{-1\}[\s\S]*focus:outline-none/);
  assert.match(source, /if \(event\.detail > 0\) \{\s*listboxRef\.current\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(source, /<MultiNodeSelect[\s\S]*value=\{selectedClients\}[\s\S]*onChange=\{setSelectedClients\}/);
  assert.doesNotMatch(source, /<NodeSelectorDialog/);
  assert.match(source, /runReturnRouteBatchCreate\(clients,[\s\S]*request\("\/add"/);
  assert.match(source, /if \(task\?\.id\) \{\s*await request\("\/edit", toTaskPayload\(form\)\)/);
  assert.doesNotMatch(source, /find\([^\n]*carrier[^\n]*target/);
});

test("任务列表提供明确勾选和后端批量修改入口", () => {
  assert.match(source, /const \[selectedTaskIDs, setSelectedTaskIDs\] = useState<Set<number>>/);
  assert.match(source, /allVisibleTasksSelected \? t\("common\.deselect_all"\) : t\("common\.select_all"\)/);
  assert.match(source, /<span className="sr-only">\{t\("common\.select"\)\}<\/span>/);
  assert.doesNotMatch(source, /选择当前页全部任务/);
  assert.match(source, /<RouteTaskBatchDialog/);
  assert.match(source, /t\("common\.batch_edit"\)/);
  assert.match(source, /request\("\/edit\/batch", \{ ids, \.\.\.toTaskBatchPayload\(form\) \}\)/);
  assert.match(source, /t\("return_route\.batch_description", \{ count: tasks\.length \}\)/);
});

test("回程任务、记录和规则表格使用圆角边框并适配手机卡片", () => {
  assert.match(source, /admin-responsive-table-wrap overflow-hidden rounded-md border border-\[var\(--gray-a5\)\]/);
  assert.match(source, /className="admin-responsive-table w-full min-w-\[1120px\]/);
  assert.match(source, /data-label=\{t\("return_route\.task_node"\)\}/);
  assert.match(source, /data-label=\{t\("return_route\.route_change"\)\}/);
  assert.match(source, /data-label=\{t\("common\.action"\)\} className="p-3"><Flex justify="start"/);
  assert.match(source, /<th className="py-3 pl-6 pr-3">\{t\("common\.action"\)\}<\/th>/);
  assert.doesNotMatch(source, /<th className="p-3 text-right">\{t\("common\.action"\)\}<\/th>/);
});

test("手机端回程任务把同一字段的主次信息保持在同一内容列", () => {
  assert.match(source, /data-label=\{t\("return_route\.task_node"\)\}[\s\S]*return-route-cell-pair/);
  assert.match(source, /data-label=\{t\("return_route\.carrier_region"\)\}[\s\S]*return-route-cell-pair/);
  assert.match(source, /data-label=\{t\("return_route\.route"\)\}[\s\S]*return-route-cell-pair/);
  assert.match(source, /data-label=\{t\("return_route\.last_probe"\)\}[\s\S]*return-route-cell-pair/);
  assert.match(source, /data-label=\{t\("common\.status"\)\}[\s\S]*return-route-cell-content/);
});

test("CN2 待确认不显示切线确认次数", () => {
  assert.match(source, /status\.candidate_line === "CN2 待确认" \? null/);
  assert.match(source, /status\.candidate_count\}\/\{needed\}/);
});
