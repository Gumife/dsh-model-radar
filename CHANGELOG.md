# Changelog

## 0.2.0 — 2026-12-26

### 数据源与同步
- 改为以官方共享的 `ctx.modelDirectories.directoryFor(sessionId)` 快照为准：当前选择、待确认选择、提供方/模型列表与官方选择器同一份状态；外部切换模型或推理档位时即时跟随。
- 官方服务不可用（旧宿主、会话未绑定、快照异常）时整体回退 `/radar/api`，合并数据带 try/catch。
- 修复官方目录 `LocalizedText` 徽标（`badge.text: {en, zh}`）被直接当作 React 子节点渲染导致的 React error #31（滚动到带徽标的模型行时崩溃）；统一经宿主 `locale.resolveText` 解析 name / description / badge.text / failures。
- `useEfforts` 同模型切换推理档位时滑条跟随，不重复拉取档位。
- 提供方左列高亮跟随当前模型。
- 回退路径的 catalog 请求增加代际守卫，旧响应不覆盖新状态；旧会话数据不再闪现。
- 宿主 catalog 缓存在 `llm/adapters-updated` 时立即失效；`select` 回传宿主归一化后的实际选择。

### 健壮性
- 新增 `RadarBoundary` 错误边界：渲染异常时保留可点的胶囊并展示错误文本，不再整颗消失。
- 新增宿主 `/radar/api` 的 `clientLog` 命令：错误堆栈写入 `~/.dsh/plugin-logs/dsh-model-radar.ndjson`；同时监听 window error / unhandledrejection。
- 订阅改用 `useState` + `useEffect`（快照引用相等才 setState），目录实例按会话固定。

### 兼容性（DSH 0.3.0-rc.5）
- 宿主/客户端 `inject` 收敛为 `webServer`；`/radar/api` 使用 `auth: 'required'`（替代已移除的 `connection.requestRejection`）。

### 改名
- 显示名改为「模型列表」/「Model List」（原「模型雷达」/「Model Radar」）。包名、目录、槽位 id、`/radar/api` 路由不变。

### 测试
- `verify-client.mjs` 增加官方目录订阅/外部跟随/`directory.select`、错误边界、回退乱序响应等用例。
- 新增 `tests/dom.mjs`（真实 React 19 + jsdom）：胶囊/面板/LocalizedText 徽标/滚轮滚动/外部跟随/选择/错误边界/回退。
- `verify-host.mjs` 增加 `clientLog` 与 select 归一化用例；`tests/catalog.mjs` 增加缓存失效用例。

### 已知限制
- 依赖 DSH 内部接口（`llm.listProviders/listModels/resolveModelInfo`、`sessionController.selectModel`、`agentDefaultModel`、`ctx.modelDirectories` 等），DSH 升级可能再变；`engines.dsh` 为 `>=0.2.2-rc.2 <0.4.0-0`，实际验证于 0.3.0-rc.5。
- 仅中/英文界面。
- 积分到期徽标依赖仓库外脚本写入 `~/.dsh/credits-expiry/latest.json`，可选。
- `REGISTER_SEAT`（接管官方模型座位）默认关闭。
