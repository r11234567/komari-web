# Web 测试

从递归检出开始，使用 [.node-version](../../.node-version) 和 [.npm-version](../../.npm-version)，以 `npm ci` 安装依赖。跑 `npm test`、`npm run lint`、`npm run test:proto`、`npm run test:dependency-security`，再分别验证 `npm run build`（主题）及 `npm run build:system`（后台）。[CI 工作流](../../.github/workflows/ci.yml)保留 Node 22 的主题构建兼容检查；完整测试和默认主题产物扫描在固定的 Node 24 环境运行。

本机可运行 `npm run test:credential-components`、`npm run test:workspace-components` 和 `npm run test:workspace-ui` 重现 CI 的组件检查。运行 `npx --no-install playwright install chromium`，再运行 `npm run test:browser`。Web 浏览器用例使用合成服务验证 README、管理入口、终端和文件操作；实际 Agent 采集到面板展示的回归由面板的 [Traffic evidence E2E](https://github.com/r11234567/komari/blob/main/.github/workflows/traffic-evidence-e2e.yml) 验证。发布前同时核对跨仓文档路径和锚点。
