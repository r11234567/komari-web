# Web 测试

从递归检出开始，以 `npm ci` 安装依赖。跑 `npm test`、`npm run lint`、`npm run test:proto`、`npm run test:dependency-security`，再分别验证 `npm run build`（主题）及 `npm run build:system`（后台）。[CI 工作流](../../.github/workflows/ci.yml)还注册专门的安全/集成测试。

浏览器场景验证管理入口、两套站点边界、临时 SSH 文档的语言和诊断锚点、真实流量页和文件操作。后端链接和目标文档不可只测字符串，发布前核对跨仓文件与锚点存在。
