# CityRail 调度实验室 · 《城市与地铁》社区修改版

> **非官方社区改版**，仅限非商业学习研究，不代表原作者立场。
> 原作者：[VinsonFung](https://github.com/VinsonFung) · 原版游戏：<https://city-and-metro.pages.dev> · 原始仓库：<https://github.com/VinsonFung/city-and-metro>
> 本改版仓库：<https://github.com/258014/city-and-metro>（Fork 自上游 `main`，不向上游提交 PR）

## 这是什么

在《城市与地铁》v3.4 网页版之上，以**最小侵入的 mod 形式**接入 CityRail 的调度实验室面板：

- 右下角坞新增一个「CityRail 调度」入口（与「地铁芯」「满意度」同排）。
- 点击后打开全屏面板，内嵌 CityRail 打包产物（React 子应用，`mods/cityrail/app/`）。
- **P1 桥接（只读）**：面板顶栏实时显示宿主当前城市、游戏时钟、线路 / 站点 / 区段数量；桥接层通过 `postMessage` 把宿主状态发给 iframe，并暴露 `CM.CityRailMod` 作用域 API。
- 不改宿主引擎、线网模型、渲染、存档格式；只新增命名空间 `CM.CityRailMod` 与若干 `crm-*` / `cityrail-*` 前缀样式。

## 改动清单（相对上游 v3.4）

| 路径 | 变更 |
|---|---|
| `mods/cityrail/mod.js` | 新增：桥接层 + 右下角坞入口 + 全屏浮层 + `CM.CityRailMod` API |
| `mods/cityrail/mod.css` | 新增：mod 样式（全部 `crm-` / `cityrail-` 前缀） |
| `mods/cityrail/app/` | 新增：CityRail 构建产物（静态 React 子应用，原样发布） |
| `index.html` | 头部加 `mod.css`；`template#startup` 中 `js/main.js` 前加 `mod.js` |
| `scripts/verify-game.mjs` | `gameEntries` 增加 `mods`；`mods/cityrail/app/` 作为不透明静态包跳过宿主脚本 VM / 引用校验 |
| `game-manifest.json` | 由 `node scripts/verify-game.mjs --write` 重新生成（含 mod 文件哈希） |
| `README.md` | 顶部加社区修改版声明 |

## 使用

```bash
# 本地开发：任意静态服务器指向仓库根目录即可
node scripts/build.mjs          # 官方构建；产出 dist/（已包含 mods/）
node scripts/verify-game.mjs --dist
# 打开 dist/index.html（需通过 http 静态服务，而非 file://）
```

进入任意城市（例如青湾教程）后，右下角出现「CityRail 调度」胶囊按钮，点击打开面板；`Esc` 或「返回城市」关闭；回到主菜单 / 沉浸模式时入口随宿主坞自动隐藏。

## 桥接 API（`window.CM.CityRailMod`）

| 方法 | 说明 |
|---|---|
| `getHostState()` | 读取宿主 `CM.game`，返回 `{ city, mapId, clock, speed, paused, counts, lines[] }`；`lines[].stationNames` 来自 `compiled.routes[].stIds` 的主交路站序 |
| `subscribe(fn)` | 订阅状态变化（约 700ms 轮询 + 宿主 `network / month / money / speed / draft` 事件），返回取消函数 |
| `refresh()` | 立即重读并广播 |
| `open()` / `close()` / `toggle()` / `isOpen()` | 控制面板 |

iframe 协议（`postMessage`，同源 `*` 仅本地 PoC）：

```js
// 宿主 → iframe
{ source: 'cityrail-host', type: 'host-state', version: 1, state: { ... } }
```

CityRail 子应用后续可在 `window.addEventListener('message', ...)` 中消费 `host-state`，或直接读取同源 `parent.CM.CityRailMod.getHostState()`。

## 已知边界

- P1 仅只读桥接 + 界面共存：CityRail 面板目前仍展示自身演示数据，尚未用宿主线网驱动。
- `mod.js` 入口同步依赖宿主 `.br-dock` / `ui.opsDock` 的 DOM 结构；上游大改版时需复核。
- 未验：移动端 / 横屏浮层、真机触控；上游其余独立部署产物（Cloudflare 配置等）未改。

## 许可

- 上游代码与素材：Copyright © 2026 VinsonFung，**非商业许可 1.0**，全文见 `LICENSE.txt`；第三方素材许可见 `THIRD_PARTY_NOTICES.txt`、`licenses/`。
- 本改版新增代码（`mods/cityrail/mod.js`、`mod.css` 及 CityRail 侧产物）：与上游同属非商业用途，不得商用、不得冒充官方版本；再分发请保留本文件、原作者署名与链接。

---

### 上游原始许可提示（摘自上游 README）

> 本仓库会由原作者 VinsonFung 持续维护和更新，**请不要向本仓库提交 Pull Request（PR）**。欢迎在遵守非商业许可的前提下制作社区改版，并自行部署到自己的网站。发布时，请在网站醒目位置标注这是社区修改版，并保留署名与链接。原版及社区改版均严禁商业使用。
