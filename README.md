# Komari Web Fork

Komari 面板的管理 UI 和默认公开主题。上游项目为 [komari-monitor/komari-web](https://github.com/komari-monitor/komari-web)，当前 Fork 的部署和 API 以[本面板文档](https://github.com/r11234567/komari/blob/main/docs/README.md)为准。

[本仓文档](docs/README.md) · [构建/主题](docs/guides/themes.md) · [测试](docs/development/testing.md) · [协议](docs/development/protocol.md)

```bash
git submodule update --init --recursive
npm ci
npm run dev
```

日常开发使用 Node 24。复制 [.env.example](.env.example) 到 `.env.development`，将 `VITE_API_TARGET` 设为开发面板地址。公开主题用 `npm run build`，嵌入式后台用 `npm run build:system`；两者不互换。

Web 正式版独立发 GitHub Release。先固定已发布的 Proto 和 Agent，随后从 `main` 触发 [发布工作流](.github/workflows/publish-stable.yml)。`default-theme.zip` 用于公开主题，`dist-release.zip` 是系统 UI。依赖更新和 Panel 接入见[四库发布流程](https://github.com/r11234567/komari/blob/main/docs/development/release.md)。
