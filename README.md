<div align="center">

<img src="./docs/assets/cover.jpg" alt="PrintXrayCAD Hero Cover" width="100%" />

# 3D 打印避坑 X 光与代码建模室 · PrintXrayCAD

**切片前先照一张 GPU 避坑 X 光：1 秒看穿 `>45°` 悬垂塌陷区、`<0.8mm` 漏印薄壁与 M3 / 608 轴承孔公差坑，一键自动放平最优打印朝向，并附带可接入 AI-to-CAD 流水线的无头质检门禁 CLI！**

**零安装 · 100% 浏览器本地纯几何计算 · 导出即打印 Binary `.stl` & OPC `.3mf`**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![3D Engine](https://img.shields.io/badge/3D_Viewport-Three.js_GPU_XRay-06b6d4.svg)](#核心特性)
[![CLI Gate](https://img.shields.io/badge/AI--CAD_Gate-Headless_Node_CLI-10b981.svg)](#ai-to-cad-无头质检门禁-cli)

[🚀 打开网页直接用（GitHub Pages）](https://3566264817a-cyber.github.io/print-xray-cad/) · [🔍 为什么做这个项目](#-为什么做这个项目) · [⚙️ 核心特性](#-核心特性) · [🤖 AI-CAD 无头门禁 CLI](#-ai-to-cad-无头质检门禁-cli)

</div>

---

## 💡 为什么做这个项目？（说人话版）

玩桌面 3D 打印或做材料/机械实验时，最让人血压飙升的往往不是打印机坏了，而是**画完模型直接丢进切片软件踩了低级几何坑**：
1. **打印到一半变成「塑料面条」**：零件明明朝正放好看，但内腔顶面或卡扣倒钩超过 **`45°` 悬垂**，忘了翻面或加支撑，打到一半直接垂丝塌陷；
2. **切片完薄壁神秘消失**：零件里的卡扣弹片或风道壁厚小于 **`0.8 mm`**（不到 `0.4 mm` 喷嘴两圈走线），切片后直接漏印断掉；
3. **螺丝拧不进 / 轴承撑裂座子**：SolidWorks 顺手画了个刚好的 `Ø3.0 mm` M3 孔或 `Ø22.0 mm` 608 轴承孔，没加 `0.15~0.40 mm` FDM 收缩补偿，打出来硬压直接撑裂；
4. **AI 生成的 3D 模型不能直接打**：2026 年各种 Text/Image-to-CAD 生成了一堆破洞非流形或悬空乱飞的 `.stl`，缺少自动把关的命令行质检门槛。

**PrintXrayCAD** 把专业 DFM（可制造性设计）几何分析引擎搬进了浏览器和终端命令行：**滑块一拖实时看穿所有暗坑，点一下按钮自动把零件翻平到最优面，再导出 `.stl` / `.3mf` 直接进 Bambu Studio / PrusaSlicer！**

---

## ⚙️ 核心特性

### 1. 14 款高频创客 & 高校实验室参数化模板 + 零 `eval` 安全脚本
覆盖日常开发与实验室刚需零件，全部输出 **100% 流形封闭实体**：
- **机械与传动**：`608 轴承座`、`渐开线斜齿轮`、`柔顺机构一体夹子`、`4010 散热风道`、`2020 铝型材角码`、`NEMA17 电机座`
- **高校科研实验**：`实验室离心管架 (1.5/2.0mL)`、`实验室载玻片晾干架`、`培养皿堆叠提篮`
- **创客桌面收纳**：`M3 螺丝卡扣收纳盒`、`Gridfinity 模块盒 (42mm)`、`桌面手机支架`、`桌面理线卡扣`、`SD/TF 卡实验底座`

内置 **Zero-Eval 安全参数脚本模式**：通过纯 TypeScript 递归下降 AST 解析器支持参数联动算术公式（如 `height = width * 0.5 + 4;`），严禁 `eval` / `Function` 任意脚本注入。

### 2. 真几何级可打印性 X 光分析引擎 (`src/cad/analyzer.ts`)
- **>45° 悬垂面计算**：逐三角面计算法向与热床 `+Z` 轴夹角，自动剔除已贴合热床底面，精准算出悬垂占比 `%`、面积与亮橙红面索引；
- **BVH 射线薄壁估算**：基于自研平坦 AABB BVH 加速结构沿面法向反向发射射线，实测对壁距离检出 **`< 0.8 mm` 不可打印薄壁危险区**（深红报警）；
- **拓扑水密检查**：统计边界半边共享度，精确报出破洞边（`openEdges`）与非流形边（`nonManifoldEdges`）；
- **M3 (`Ø3.2mm`) & 608 轴承 (`Ø22.2mm`) 公差体检**：支持参数元数据与 raw STL 圆柱孔自动反演识别，核验 `+0.15~0.40 mm` FDM 装配安全窗口；
- **一键「智能自动放平最佳打印朝向（Auto-Orient）」**：遍历 6 个正交方位（`+Z / -Z / +X / -X / +Y / -Y`），综合悬垂最小化与热床接触面积最大化，一键自动摆盘！

### 3. 电影级 Three.js GPU 可打印性视口 (`src/components/CadXrayViewport.tsx`)
- `RoomEnvironment + PMREMGenerator` 物理级光影 + `220×220mm` 纹理 PEI 磁吸热床网格；
- 三模式秒切：**「实体预览」** / **「🔴 打印避坑 X 光（清透青蓝安全区 · 亮橙红 >45° 悬垂 · 深红 <0.8mm 薄壁）」** / **「📐 线框拓扑体检」**；
- 严格遵循 GPU 资源生命周期管理，切换模板或卸载时完整 `.dispose()` 几何体、材质、纹理与渲染器。

---

## 🤖 AI-CAD 无头质检门禁 CLI

`cli/print-xray.mjs` 可直接在 Node 环境中作为 CI / AI-to-3D Agent 的自动化打印质检门禁（**水密失败、悬垂超限或存在 `<0.8mm` 薄壁时直接返回退出码 `1`**）：

```bash
# 查看内置 14 个参数化零件模板
node cli/print-xray.mjs list

# 生成带悬垂测试的 M3 卡扣盒 STL
node cli/print-xray.mjs generate m3-snap-box --out ./samples/m3_demo.stl

# 无头体检：若 >45° 悬垂超过 5% 或含 <0.8mm 薄壁则返回 exit code 1，并自动输出放平修复版 STL
node cli/print-xray.mjs check ./samples/m3_demo.stl --max-overhang 5 --auto-orient ./samples/m3_fixed.stl

# 输出结构化 JSON 报告供 AI Agent / GitHub Actions 消费
node cli/print-xray.mjs check ./samples/m3_fixed.stl --json
```

---

## 🛠️ 本地运行与测试（Local Development）

```bash
# 克隆仓库
git clone https://github.com/3566264817a-cyber/print-xray-cad.git
cd print-xray-cad

# 安装依赖
npm ci

# 启动开发服务器
npm run dev

# 类型检查 + 18 条 Vitest 几何与 DFM 单元测试 + 生产构建
npm run typecheck && npm test && npm run build
```

---

## 📄 开源协议（License）

本项目基于 [MIT License](./LICENSE) 开源，欢迎全球 3D 打印创客、高校实验室同学与 AI-CAD 开发者自由使用、打印分享与贡献更多实用零件模板！

## 📸 界面预览

| GPU 避坑 X 光模式（悬垂 18.4% · 61 FAIL） | 一键自动放平最佳朝向（悬垂 0.0% · 100 PASS） |
| :---: | :---: |
| ![X光模式](./docs/assets/demo-xray-default.png) | ![一键自动放平](./docs/assets/demo-auto-orient.png) |

| 实体预览模式 · 608 轴承座（M3 + 608 双公差体检） |
| :---: |
| ![608轴承座实体预览](./docs/assets/demo-solid-608.png) |
