# CityRail 调度实验室 · 《城市与地铁》社区修改版

> **非官方社区改版**，仅限非商业学习研究，不代表原作者立场。
> 原作者：[VinsonFung](https://github.com/VinsonFung) · 原版游戏：<https://city-and-metro.pages.dev> · 原始仓库：<https://github.com/VinsonFung/city-and-metro>
> 本改版仓库：<https://github.com/258014/city-and-metro>（Fork 自上游 `main`，不向上游提交 PR）

## 这是什么

在《城市与地铁》v3.4 网页版之上，以**最小侵入的 mod 形式**接入 CityRail 的调度实验室面板：

- 右下角坞新增一个「CityRail 调度」入口（与「地铁芯」「满意度」同排）。
- 点击后打开全屏面板，顶栏可在两个视图间切换：
  - **CityRail 应用**：CityRail 打包产物（React 子应用，`mods/cityrail/app/`）。
  - **ATS-P01 预览**：独立站场调度演示页（`mods/cityrail/app/ats/`，示意数据，未接引擎）。
- **只读数据桥**：宿主把当前城市、时钟、线路站序、交路时序通过 `postMessage` 与 `CM.CityRailMod` API 交给 CityRail 子应用；子应用内出现「宿主 · 城市」只读胶囊（`HostLinkBar`），可展开查看宿主线路站序，并按交路走行时分只读推演运行图/时刻表摘要。
- 不改宿主引擎、线网模型、渲染、存档格式；只新增命名空间 `CM.CityRailMod` 与 `crm-*` / `cityrail-*` / `host-link-*` 前缀样式。

## 改动清单（相对上游 v3.4）

| 路径 | 变更 |
|---|---|
| `mods/cityrail/mod.js` | 新增：桥接层 + 右下角坞入口 + 全屏浮层 + 视图切换 + `CM.CityRailMod` API（状态 schema 2：线路 / 站序 / 交路 `legSec` 等） |
| `mods/cityrail/mod.css` | 新增：mod 样式（全部 `crm-` / `cityrail-` 前缀） |
| `mods/cityrail/app/` | 新增：CityRail 构建产物（含 `hostBridge` / `HostLinkBar` / `hostTimetable`） |
| `mods/cityrail/app/ats/` | 新增：ATS-P01 独立预览原样拷贝（`index.html`、`style.css`、`preview.js`；不含 `验收记录.md`） |
| `index.html` | 头部加 `mod.css`；`template#startup` 中 `js/main.js` 前加 `mod.js` |
| `scripts/verify-game.mjs` | `gameEntries` 增加 `mods`；`mods/cityrail/app/` 作为不透明静态包跳过宿主脚本 VM / 引用校验 |
| `game-manifest.json` | 由 `node scripts/verify-game.mjs --write` 重新生成（含 mod 文件哈希） |
| `README.md` | 顶部加社区修改版声明 |

## 使用

```bash
# 本地开发：任意静态服务器指向仓库根目录或 dist/ 即可（需 http，不要 file://）
node scripts/build.mjs          # 官方构建；产出 dist/（已包含 mods/）
node scripts/verify-game.mjs --dist
```

进入任意城市（例如青湾教程）后，右下角出现「CityRail 调度」胶囊按钮，点击打开面板；顶栏切换「CityRail 应用 / ATS-P01 预览」；`Esc` 或「返回城市」关闭；回到主菜单 / 沉浸模式时入口随宿主坞自动隐藏。

## 桥接 API（`window.CM.CityRailMod`）

| 方法 | 说明 |
|---|---|
| `getHostState()` | 读取宿主 `CM.game`，返回 `{ schema: 2, city, mapId, clock, speed, paused, counts, lines[] }`；`lines[].stationNames` 为主交路站序，`lines[].routes[]` 含 `label / stationNames / legSec（秒）/ dwell（秒）/ runSec / cycleSec / cars` |
| `subscribe(fn)` | 订阅状态变化（约 700ms 轮询 + 宿主 `network / month / money / speed / draft` 事件），返回取消函数 |
| `refresh()` | 立即重读并广播 |
| `open()` / `close()` / `toggle()` / `isOpen()` | 控制面板 |
| `activeView()` / `setView('app' \| 'ats')` | 当前 / 切换面板内视图 |

iframe 协议（`postMessage`，同源 `*` 仅本地 PoC）：

```js
// 宿主 → iframe（仅 CityRail 应用视图）
{ source: 'cityrail-host', type: 'host-state', version: 1, state: { ... } }
```

CityRail 子应用侧：
- `src/mod/hostBridge.js`：校验/规范化 `host-state`（纯函数）。
- `src/engine/hostTimetable.js`：宿主交路 → 只读运行图/时刻表适配层（纯函数，按服务窗口 / 发车间隔 / 走行+停站时分推演，不写回宿主）。
- `src/components/HostLinkBar.jsx`：仅嵌入且宿主可用时显示的只读胶囊；独立运行时返回 `null`，不影响原功能。

## 已知边界

- 运行图适配按默认 06:00–23:00、每 6 分钟双向推演发车序列，仅作只读展示；不是宿主真实的分钟级排班，不参与宿主计费与客流。
- 宿主当前很多线路的发车间隔由车型/车队动态决定，桥接层只提供交路时序；更细的运行图需后续扩展。
- `mod.js` 入口同步依赖宿主 `.br-dock` / `ui.opsDock` 的 DOM 结构；上游大改版时需复核。
- 未验：移动端 / 横屏面板、真机触控；宿主其余独立部署产物（Cloudflare 配置等）未改。
- 上游受保护范围（UI、地图展示、地铁线路绘制相关代码/组件/资源）本 mod 未改动。

## 许可

- 上游代码与素材：Copyright © 2026 VinsonFung，**非商业许可 1.0**，全文见 `LICENSE.txt`；第三方素材许可见 `THIRD_PARTY_NOTICES.txt`、`licenses/`。
- 本改版新增代码（`mods/cityrail/` 与 CityRail 侧新增模块）：与上游同属非商业用途，不得商用、不得冒充官方版本；再分发请保留本文件、原作者署名与链接。

---

### 上游原始许可提示（摘自上游 README）

> 本仓库会由原作者 VinsonFung 持续维护和更新，**请不要向本仓库提交 Pull Request（PR）**。欢迎在遵守非商业许可的前提下制作社区改版，并自行部署到自己的网站。发布时，请在网站醒目位置标注这是社区修改版，并保留署名与链接。原版及社区改版均严禁商业使用。
