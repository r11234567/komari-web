# Web 的协议依赖

通用契约在[协议仓](https://github.com/r11234567/komari-proto/blob/main/docs/README.md)。本仓通过 `file:third_party/komari-proto` 及锁文件使用提交的 TypeScript 客户端。先递归初始化 gitlink，再用 `npm ci`，其 preinstall 核对子模块；`npm run test:proto` 验证安装与 pin。面板消费本仓时，嵌套协议和面板直接协议必须一致。
