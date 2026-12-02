# Komari Web Fork

Komari 面板的管理 UI 和默认公开主题。上游项目为 [komari-monitor/komari-web](https://github.com/komari-monitor/komari-web)，当前 Fork 的部署和 API 以[本面板文档](https://github.com/r11234567/komari/blob/main/docs/README.md)为准。

[本仓文档](docs/README.md) · [构建/主题](docs/guides/themes.md) · [测试](docs/development/testing.md) · [协议](docs/development/protocol.md) · [更新日志](CHANGELOG.md)

```bash
git submodule update --init --recursive
npm ci
npm run dev
```

日常开发使用 Node 24。复制 [.env.example](.env.example) 到 `.env.development`，将 `VITE_API_TARGET` 设为开发面板地址。公开主题用 `npm run build`，嵌入式后台用 `npm run build:system`；两者不互换。

[最新正式版](https://github.com/r11234567/komari-web/releases/latest)提供两个独立的包：`default-theme.zip` 用于公开主题，`dist-release.zip` 供面板构建嵌入系统 UI。资产 `SHA256SUMS` 可用来校验下载，`release-pins.json` 记录 Proto 和 Agent 的正式标签、提交和安装器校验值。固定这些依赖、补齐 Changelog 后，以 `chore(release): <版本>` 为提交标题合入 `main`。同一提交的 CI 和 CodeQL 通过后自动[发布](.github/workflows/publish-stable.yml)；具体见[四库发布流程](https://github.com/r11234567/komari/blob/main/docs/development/release.md)。
