# 模型列表（dsh-model-radar）

> 输入框下面多一颗胶囊。点开是「提供方在左、模型向右展开」的目录面板，搜索、切模型、调推理等级都在一个弹层里完成。

**兼容范围**：DeepSeek Harness `>=0.2.2-rc.2 <0.4.0-0`（见 `package.json` 的 `engines.dsh`），实际验证版本为 0.3.0-rc.5。插件走的是 DSH 的内部接口（见文末「兼容性与限制」），DSH 大版本升级后可能需要跟着修。

## 为什么还要一个模型选择器

Harness 自带的模型选择器是一个下拉。模型一多就得滚，而且它只回答「选哪个」，不回答另外三件事：哪些提供方现在可用、这个渠道还剩多少额度、我最近点过什么。

模型列表把这几个问题摊在一屏里：左边提供方和它下面的模型数量，右边是选中提供方的全部模型，顶上一行搜索，最近用过的排在最前。

它**不接管**官方那个选择器——官方那颗按钮始终在座、始终可用，模型列表只是同一行里多出来的一颗胶囊，两套共存。

## 它做什么

- **按提供方分组的目录**：搜索、浏览、点一行就切换。
- **与官方选择器共享状态**：当前模型、待确认选择、模型列表都来自官方 `ctx.modelDirectories` 的同一份会话快照；在官方选择器里换模型或档位，这里会立刻跟上。
- **最近使用**：从会话事件里折叠得出，不额外存盘。
- **推理等级滑条**：松手即生效（乐观更新），不等宿主回话。版式照 Codex 桌面应用的强度选择器做——标签和档位占上一行，滑轨独占下一行整宽，28px 胶囊配 28px 白色圆钮；越往上越热，顶档换成 Codex 自己的深紫渐变（#3b1178 → #c084fc）加星尘与外发光。滑到端点的落位有轻微挤压，游标位移走临界阻尼弹簧，不会来回弹。
- **积分到期徽标**（可选）：提供方行上显示这个渠道还有多少分快过期。数据来自外部脚本写入的本地快照，没有该文件时徽标区为空，其余功能完全不受影响。
- **出错不消失**：渲染异常由 `RadarBoundary` 兜底，仍留一颗可点的胶囊（点击显示错误），并把堆栈写入 `~/.dsh/plugin-logs/dsh-model-radar.ndjson`。

## 安装

需要 DeepSeek Harness。版本区间看 `package.json` 的 `engines.dsh`，不满足时宿主会直接拦下并说明原因。

**方式一：直接从 GitHub 装**（不用先克隆，锁当时 HEAD commit）

```powershell
plugin_manager install_bundle(target='github:Gumife/dsh-model-radar')
```

**方式二：克隆到本地再指向目录**（要改代码用这个，改完重启即生效）

```powershell
git clone https://github.com/Gumife/dsh-model-radar.git
plugin_manager install_bundle(target='<克隆路径>/dsh-model-radar')
```

不要手改 profile 的 `package.json` / `cordis.patch.yml`，也不要在 profile 目录跑 pnpm；卸载走 `remove_bundle`。

<details>
<summary><strong>为什么声明了两个挂载槽位</strong></summary>

`cordis.patch.yml` 同时挂 `conversation.composer.dock` 与 `conversation.hero.options`。宿主在**新会话空态**渲染的是 hero 行而不是 dock 行，只挂一个会有一段时
间看不见入口。两槽互斥，不会同时出现。

</details>

**改完 `client.js` 或 `index.js` 必须整进程重启宿主，刷新页面不够。**

## 用法

点胶囊 → 搜索或按提供方浏览 → 点一行切换模型 → 滑条调推理等级。

## 结构

| 文件 | 作用 |
| --- | --- |
| `index.js` | Host 半，注册 `POST /radar/api`，六个命令：`catalog` / `modelInfo` / `select` / `credits` / `creditsRefresh` / `clientLog` |
| `client.js` | Client 半，两个槽位各挂一颗胶囊与各自弹层 |
| `cordis.patch.yml` | 挂载声明（`name` 必须等于包名） |
| `verify-host.mjs` | Host 半契约测试，桩驱动 |
| `verify-client.mjs` | Client 半契约测试，**真实执行** factory |
| `tests/*.mjs` | 纯函数单测（格式化 / 目录缓存 / 到期文案）与真实 React 的 DOM 测试 |
| `build-preview.mjs` | 用组件真实输出渲染 `preview.html` |

## 数据流

- **优先**：官方共享目录 `ctx.modelDirectories.directoryFor(sessionId)` 的快照（当前/待确认选择、模型分组、失败信息）。订阅用 `useState` + `useEffect`，快照引用相等才更新；目录实例按会话固定。
- **补充**：模型列表自己的 `/radar/api` 只补上下文窗口、输入模态、最近使用等展示字段；官方目录里的文本字段（如 `badge.text` 的 LocalizedText `{en, zh}`）会先经宿主 `locale.resolveText` 解析成字符串再渲染。
- **回退**：宿主没有 `modelDirectories`（旧版 DSH）、会话未绑定或共享快照异常时，整体退回 `/radar/api`；回退路径带请求代际守卫，旧响应不会覆盖新状态。
- **选择**：统一走 `directory.select()`（官方 generation 守卫）；失败回退 `api('select')`。
- **错误**：`RadarBoundary` 包住胶囊，渲染异常时保留可点的胶囊并显示错误；`componentDidCatch` 与 window `error` / `unhandledrejection` 都通过 `clientLog` 写入 `~/.dsh/plugin-logs/dsh-model-radar.ndjson`。

数据全部来自宿主 API（`llm.listProviders` / `llm.listModels` / `llm.resolveModelInfo` / `sessionController.selectModel`）。**零第三方依赖**（`devDependencies` 只用于测试），不 import 任何 `dsh-connect-*`。

## 积分到期徽标（可选）

徽标挂在**提供方行**上，数据来自 `~/.dsh/credits-expiry/latest.json`，由外部脚本写入，**脚本不在本仓库内**。

- 窗口 2 天。三种形态：`1258·2d` / `604·16h`（窗口内将过期，不足一天时按小时报）、`!N`（已过期但仍有余额）、`?N`（账号读不到）。干净渠道不显示 0。
- 数字一律从快照的**逐笔明细**按上面的窗口重算，不信快照里存的总数——那个数是写快照的脚本按它自己的窗口算的。唯一的例外是账号没有逐笔明细，此时退回存的总数，**并且标题改口不再宣称窗口**：退回的数字属于哪个窗口无从得知。
- 页脚那个「快照 Nh」不是装饰——它是这组数字的可信边界。

## 验证

```powershell
npm install             # 仅安装开发依赖（react / react-dom / jsdom），用于 tests/dom.mjs
npm run verify          # 一次跑完：纯函数单测 + host/client 契约 + 列预算 + 真实 React DOM 测试
npm run test            # 只跑 pure-function 单测
npm run verify:contract # host + client 契约
npm run verify:budget   # 提供方列预算
npm run test:dom        # 真实 React 19 + jsdom：胶囊/面板/徽标/滚动/跟随/选择/错误边界/回退
```

`npm run test` 与 `verify:contract` / `verify:budget` 全部桩驱动，不需要登录态，也不碰真实 profile；`npm run test:dom` 需要先 `npm install`。

`verify-client.mjs` 会**真实执行** factory——`node --check` 抓不到加载期错误（比如 CSS 模板里混进反引号），靠它抓。

`node build-preview.mjs` 生成 `preview.html`：用组件真实输出渲染，但毕竟不是宿主页面，dock 行里的邻居与主题变量还得进 GUI 看一眼。

## 兼容性与限制

- 走的是 DSH 内部接口：`ctx.modelDirectories`、`llm.listProviders` / `listModels` / `resolveModelInfo`、`sessionController.selectModel`、`agentDefaultModel`、`agents.get`、`session.snapshotEvents`、`webServer.register(auth)`。DSH 升级可能改这些接口（0.2.x → 0.3.0 已经改过鉴权接口和徽标的数据形状）；`/radar/api` 有回退，但不能保证永远免修。
- 界面只有中文和英文。
- 积分徽标需要仓库外的报告脚本；没有它只是不显示徽标，不影响选模型。
- `REGISTER_SEAT` 开关默认关闭：打开后模型列表会顶替输入框里的官方模型座位（风险自负，见 `client.js` 顶部说明）。
- 出问题时先看 `~/.dsh/plugin-logs/dsh-model-radar.ndjson`（`command=client` 是前端上报的堆栈，其余是宿主命令失败记录）。
