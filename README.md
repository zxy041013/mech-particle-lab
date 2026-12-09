# MechLab · 机械专业 3D 手势粒子实验室

> **全程不碰鼠标键盘，纯手势隔空操控 20 万粒子的机械专业可视化实验**  
> 纯前端 **WebGL2 Transform Feedback**（20 万粒子 60 FPS GPU 物理）+ **本地离线 MediaPipe 21 关键点手势引擎** + 三大真实运动学机械模型 + 分层爆炸图与《机械原理》微卡片。

[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-58d5ff)](LICENSE)
![Offline Ready](https://img.shields.io/badge/100%25%20Offline-纯本地离线不传图-34d399)
![WebGL2](https://img.shields.io/badge/WebGL2-Transform%20Feedback%20200K-ffc848)
![MediaPipe](https://img.shields.io/badge/MediaPipe-21%20Keypoints%20Offline-38ebd6)
![TypeScript](https://img.shields.io/badge/TypeScript-Vite-c285ff)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-在线体验-ff6e40)](https://zxy041013.github.io/mech-particle-lab/)

👉 **在线体验地址（GitHub Pages）**：https://zxy041013.github.io/mech-particle-lab/

> **🔒 100% 纯本地离线运行 · 涉密图纸绝不上传云端**  
> 本项目**零外部 CDN、零云端上传、零 API Key**：WebGL2 20 万粒子渲染、MediaPipe 21 关键点手势识别（`public/mediapipe/`）、OpenCASCADE STEP/STP 解析（`public/occt/`）、IndexedDB 多模型持久化与本地拆件/打包脚本**全部在你自己的浏览器和电脑本地运行**——毕业设计/企业保密图纸绝不外传，断网的答辩教室与展厅大屏照样 60 FPS 稳跑！

---

## 原创声明与使用规范

- **原创作者**：本项目由 **[@zxy041013](https://github.com/zxy041013)** 原创设计与开发，官方仓库唯一地址为：https://github.com/zxy041013/mech-particle-lab
- **开源协议**：本项目采用 **[GNU AGPL-3.0（Affero General Public License v3.0）](LICENSE)** 开源协议。
- **署名与传播要求**：
  - 欢迎学习、教学演示、Fork 与二次开发；
  - 任何形式的**二次开发、线上部署（含网页托管、展厅/课堂大屏部署）以及录制发布短视频或图文演示**，均须清晰保留原作者署名（`@zxy041013`）与原仓库链接（`https://github.com/zxy041013/mech-particle-lab`）；
  - 根据 GNU AGPL-3.0 协议，若您修改本项目代码并对外提供网络服务/在线访问，须以相同 AGPL-3.0 协议同步向用户公开修改后的完整源代码。

---

## 视觉预览

| 行星齿轮减速器（反手 0.22× 慢速剖析） | 四缸往复式内燃机（1-3-4-2 爆炸视图） | 六轴工业机械臂（双手分合操控） |
| :---: | :---: | :---: |
| ![行星齿轮减速器](docs/preview-gearbox.jpg) | ![四缸往复式内燃机](docs/preview-engine.jpg) | ![六轴工业机械臂](docs/preview-robot.jpg) |

> 仓库内自带完整 30 秒 1080p 演示成品视频：[output/mechlab-douyin-16x9.mp4](output/mechlab-douyin-16x9.mp4)

---

## 核心特性

- **真 WebGL2 Transform Feedback 20 万粒子引擎 + 3 档清晰度渲染**：双缓冲 Ping-Pong GPU 粒子物理、32 组部件刚体/运动学矩阵实时联动、切模宇宙涡旋重组；默认开启 **`💎 精密实体` 真实 Z-Buffer 深度遮挡与锐边立体着色**（告别粒子光雾发糊），一键切换 **`📐 CAD 蓝图`** / **`✨ 全息星云`**（快捷键 `V`），支持选中零件 **`🎯 仅看此件` 孤立查看** 与右下角 **`主 / 俯 / 左 / 轴`** 标准三视图视角快速对齐。
- **X / Y / Z 实时全息 CT 动态剖切（v2.5 新增）**：点击右上角「**CT 剖切**」或按快捷键 `X`，可在所有内置模型与自定义导入模型（含 SolidWorks `.STEP` / `.mechlab.zip`）上实时拖动 X/Y/Z 任意剖切面，剖面边缘自动呈现**激光金 CT 发光截面带 + 3D 线框标尺**，支持**反向保留**与**自动往复扫描**，且剖切后可直接鼠标点击或食指隔空瞄准选中暴露出来的内部零件！
- **一键导出答辩与论文素材包（v2.5 新增）**：右上角「**导出素材**」菜单内置 4 项零外部依赖导出：
  - **透明底高清 PNG（纯粒子模型 / 含结构引线标注）**：直接拖进深色或浅色 PPT / 毕设答辩幻灯片；
  - **BOM 零件原理表（Markdown + Excel/WPS UTF-8 CSV）**：自动汇总零件中英文名称、核心原理、公式、参数规格、关联课程与运动方式，WPS/Excel 打开零乱码。
- **三大机械专业程序化 3D 模型（带真实机构运动学）**：
  1. **行星齿轮减速器**：上下剖分箱体、太阳轮（$Z=24$）、3 组 120° 均布行星轮（零滑移公转 + 反向自转 $\omega_p = -2\omega_c$）、内齿圈（$Z=72$）、行星架（$i=4.0$）、深沟球轴承。
  2. **四缸往复式内燃机**：顶置 1:2 配气凸轮轴、气缸盖燃烧室、1-3-4-2 点火序四缸活塞与三道活塞环、工字截面连杆（精确曲柄滑块运动学）、平面四拐曲轴与平衡重、剖面缸体、惯性飞轮。
  3. **六轴工业机械臂**：铸造底座、J1 腰部回转、J2 肩部谐波减速关节、大臂、J3/J4 肘部驱动、小臂与 J5/J6 球形手腕、伺服平行夹爪（完整 6-DOF D-H 串联正运动学）。
- **离线 MediaPipe 21 关键点手势识别 + 防误触调参面板**：
  - 已将 WASM 与 `hand_landmarker.task` 全部预置在 `public/mediapipe/`，国内环境无需外网即可秒开。
  - **防慢速张手误触响指算法**：同时校验「拇指–中指预捏合 → 瞬时释放脉冲 → 中指向掌心内扣位移 → 其余手指未同步张开」，并在左侧面板提供 3 通道实时仪表与 8 项阈值滑块。
  - **反手翻转识别**：基于手掌刚体三角形（`0-5-17`）归一化二维叉积与左右手标签判断掌心/手背朝向。
- **双路径自定义机械模型生态（v2.0 新增）**：
  - **路径一 · 网页端直传（已有拆件模型 / CAD 装配体）**：点击底部「`+ 导入模型`」或直接拖拽文件进页面，支持 **10+ 种格式**（`GLB` / `glTF`+`.bin`+贴图 / `OBJ`+`.mtl` / `FBX` / `STL` / `PLY` / `DAE` / `3MF` / `3DS` / 机械 CAD **`STEP` & `STP` & `IGES`** / **`.mechlab.zip`**）。单文件多壳体自动在浏览器内做**拓扑连通分量拆壳**；真焊死单壳体则自动回退为粒子扩散。所有导入均在本地浏览器完成，并通过 **IndexedDB 持久化**（支持挂多个自定义模型，刷新不丢失）。
  - **路径二 · 三合一通用 Agent Skill 流水线（整体模型拆件 / 原理编排 / 工程三视图转 3D）**：仓库 `skills/` 目录内置三个遵循通用 `SKILL.md` 规范的 Agent 技能（兼容 Antigravity / Claude Code / Codex / Cursor），**零云端 API Key、免装 Blender**：
    1. **`mechlab-part-splitter`**（智能拆件）：多级拆件（原生层级/STEP 实体 → 连通域拆壳 → 焊死壳体锐边/轴向切分），支持 `--merge` / `--cut` 二次微调，自动导出多部件 `model.glb` 与纯 Node 渲染的编号爆炸预览图 `parts-preview.png`；
    2. **`mechlab-part-author`**（功能原理与运动配置）：Agent 看图预填 80% 机械原理、公式、课程标签与声明式运动（`static / spin / reciprocate / oscillate`），引导用户审改确认后校验并一键打包为可随处分享拖入的 **`.mechlab.zip`**；
    3. **`mechlab-blueprint-to-3d`**（**v2.5 新增 · 工程三视图转 3D 装配包**）：直接把 SolidWorks / AutoCAD /《机械制图》平面三视图/剖视图（`JPG`/`PNG`/`PDF`/`DXF`）发给你的多模态 AI Agent，自动提取轮廓、尺寸标注与标题栏材料，先出「尺寸确认表」防错，再用内置纯 Node 参数化实体建模器（支持阶梯轴、带螺栓圆法兰、渐开线直齿轮、内齿圈、深沟球轴承、锥体、O 形圈等）一键生成 `model.glb` + `parts-preview.png` + `.mechlab.zip`！
- **部件机械原理微卡片 & 录屏友好工具**：
  - 点击任意动态引线标注或进入反手讲解，右侧展示部件力学/运动学公式、工艺参数与关联机械专业核心课程。
  - 内置「真人 30s 抖音提词跟拍录屏器」、「30s 全息虚拟手势演播」与 WebAudio 合成机械交互音效。

---

## 自定义模型双路径指南

### 路径一：已有拆件模型 / CAD 装配体 → 直接上传网页
1. 打开网页（本地 `http://127.0.0.1:5173/` 或在线版 `https://zxy041013.github.io/mech-particle-lab/`）；
2. 点击底部栏 **`+ 导入模型`** 或直接将文件拖进画布（带 `.bin`/`.mtl`/贴图时可一次全选拖入）；
3. 支持格式：`GLB`、`glTF`、`OBJ`、`FBX`、`STL`、`PLY`、`DAE`、`3MF`、`3DS`、**`STEP` / `STP` / `IGES`** 以及 **`.mechlab.zip`**；
4. 导入后自动采样 20 万发光粒子并存入本地 IndexedDB，刷新页面不丢失，点自定义标签上的 `×` 可随时移除。

### 路径二：只有整体单网格模型 或 平面三视图纸 → 配合 3 个内置 Agent Skill 使用
在任意支持 `SKILL.md` 的 AI Agent 中加载本仓库，或直接运行脚本：

```bash
# 场景 A：已有 3D 整体单网格模型 → 拆件 + 原理打包
node skills/mechlab-part-splitter/scripts/split_model.mjs <你的模型.stl|.obj|.glb|.step> \
  --out ./work/my-part --mode auto --parts 6

# （可选）按预览图编号合并碎块或沿轴向平面剖切
node skills/mechlab-part-splitter/scripts/split_model.mjs <你的模型> \
  --out ./work/my-part --merge 2+5 --cut 1:y:0.0

# 编辑完 mechlab.manifest.json（原理卡 + spin/reciprocate/oscillate 运动）后校验打包
node skills/mechlab-part-author/scripts/pack_mechlab.mjs \
  --model ./work/my-part/model.glb \
  --manifest ./work/my-part/mechlab.manifest.json \
  --out ./output/my-part.mechlab.zip

# 场景 B：只有 SolidWorks / AutoCAD 二维三视图纸 → 参数化重建 3D 装配包（零 API Key、免装 Blender）
# 在 Agent 中发送图纸，或直接运行内置三视图范例：
node skills/mechlab-blueprint-to-3d/scripts/blueprint_to_glb.mjs \
  --spec skills/mechlab-blueprint-to-3d/examples/flanged-shaft-blueprint.json \
  --out ./work/blueprint-demo \
  --pack ./output/flanged-shaft-gear.mechlab.zip
```

将生成的 `my-part.mechlab.zip` 直接拖入 MechLab 网页，即可获得**真实零件爆炸视图 + 专属机械原理微卡片 + 零件旋转/往复运动联动**！

---

## 手势与快捷键对照

| 手势动作 | 触发效果 | 键盘 / 鼠标兜底 |
| :--- | :--- | :--- |
| **握拳** | 聚合装配，恢复全速精密联动 | `F` / 点击「握拳 · 聚合」 |
| **张开手** | 分层拆解爆炸视图，镜头自动拉远 | `O` / 点击「张开 · 拆解」 |
| **反手翻转** | 进入 `0.22×` 慢速讲解与部件原理卡 | `B` / 点击「反手 · 讲解」 |
| **打响指** | 20 万粒子涡旋重组，切换下一模型 | `N` / `1` `2` `3` / 底部切换栏 |
| **双手分合** | 自由缩放与空间姿态旋转 | 鼠标左键拖拽旋转 + 滚轮缩放 |
| **👌 捏住拖动** | 拇指食指捏住、其余三指张开后移动手：像抓住模型一样旋转（选中零件时只转该零件），松手顺势滑一下 | 鼠标左键拖拽 / `A` `D` |
| **✌️ 剪刀手上下移** | 食指中指伸出、无名指小指收起：向上移动放大、向下移动缩小 | 滚轮 |
| **食指瞄准** | 悬停 0.55s 或拇食捏合隔空选中零件 | 直接点击 3D 零件 / 引线标签，`A` / `D` 旋转 |
| **CT 剖切 & 画质/导出** | X/Y/Z 实时剖切 / 切换 3 档画质 / 三视图 & 导出 | `X` / `V` / 右下角「主·俯·左·轴」/「导出素材」 |
| **录屏辅助** | 开关摄像头 / 纯净模式 / 自动演播 / 音效 | `C` / `H` / `Space` / `M` |

---

## 快速开始

环境要求：Node.js 18+（建议 20/22+），支持 WebGL2 的现代浏览器（Chrome / Edge / Safari）。

```bash
# 1. 克隆仓库
git clone https://github.com/zxy041013/mech-particle-lab.git
cd mech-particle-lab

# 2. 安装依赖
npm install

# 3. 启动本地开发服务（默认 http://127.0.0.1:5173/）
npm run dev
```

### 构建生产版本 & 重新导出 1080p 演示视频

```bash
# 打包静态站点到 dist/
npm run build

# 逐帧渲染导出 30 秒 1920x1080 带同步机械音效的 MP4
# 脚本会自动启动一个本地 Vite 服务；Windows / macOS / Linux 均可（自动查找 Chrome / Edge）
npm run render:douyin
```

可选环境变量：`CHROME_PATH`（指定浏览器）、`MECHLAB_URL`（复用已启动的 `npm run dev` 地址）、`RENDER_FRAMES=60`（只渲染前 N 帧做快速自检）、`RENDER_OUT=路径.mp4`（另存，不覆盖仓库里的演示视频）、`ANGLE_BACKEND`（无 GPU 的 Linux 可设为 `swiftshader`）。

---

## 项目目录结构

```text
mech-particle-lab/
├── index.html                             # 页面主结构、+ 导入模型入口与拖拽蒙层
├── public/mediapipe/                      # 本地离线 MediaPipe WASM 与手部关键点模型
├── public/occt/                           # 本地按需懒加载 OpenCASCADE (STEP/IGES) WASM
├── skills/
│   ├── mechlab-part-splitter/             # Skill 1：本地多级拆件技能 (SKILL.md + CLI + 预览图渲染)
│   ├── mechlab-part-author/               # Skill 2：机械原理与声明式运动编排 (SKILL.md + .mechlab.zip 打包)
│   └── mechlab-blueprint-to-3d/           # Skill 3：工程三视图纸转 3D 粒子装配包 (零 API Key、免装 Blender)
├── docs/                                  # README 预览图
├── output/mechlab-douyin-16x9.mp4         # 30 秒 1080p 演示成品视频
├── scripts/render-douyin-mp4.mjs          # 自动化 Chrome + FFmpeg 1080p 视频渲染脚本
├── .github/workflows/deploy.yml           # GitHub Pages 自动构建部署工作流
└── src/
    ├── main.ts                            # 主循环、自定义模型管理与键鼠/手势调度
    ├── styles.css                         # 暗黑磨砂玻璃 HUD、拖拽蒙层与提词条样式
    ├── types.ts                           # 类型定义与 32 槽位清单契约
    ├── math/mat4.ts                       # 4x4 矩阵与 3D->2D 投影工具
    ├── engine/ParticleEngine.ts           # WebGL2 Transform Feedback 20 万粒子引擎（32 部件 + CT 剖切）
    ├── export/DefenseExporter.ts          # 一键导出透明底高清 PNG 与 BOM 零件原理表（MD / CSV）
    ├── importer/
    │   ├── modelImporter.ts               # 10+ 格式浏览器本地解析器（含 STEP WASM 与 .mechlab.zip）
    │   ├── meshSplitter.ts                # 拓扑连通分量拆壳、表面+锐边 20 万粒子采样器
    │   └── storageDB.ts                   # IndexedDB 多模型本地持久化
    ├── models/
    │   ├── manifestSchema.ts              # .mechlab.zip 清单校验与声明式运动学求值器
    │   ├── primitives.ts                  # CAD 粒子采样基元
    │   ├── planetaryGearbox.ts            # 行星齿轮减速器
    │   ├── inline4Engine.ts               # 四缸往复式内燃机
    │   └── robotArm6Axis.ts               # 六轴工业机械臂
    ├── vision/
    │   ├── GestureEngine.ts               # MediaPipe 21 关键点与防误触手势状态机
    │   └── VirtualHandChoreographer.ts    # 30 秒全息虚拟手部运动学编排器
    ├── ui/OverlayRenderer.ts              # 2D 发光骨架、响指冲击波与防重叠引线标注
    ├── recorder/DouyinDirectorRecorder.ts # 网页内置 30s 真人提词跟拍录屏器
    └── audio/SoundFX.ts                   # WebAudio 合成机械交互音效
```

---

## 开源协议

本项目基于 [GNU Affero General Public License v3.0 (AGPL-3.0-or-later)](LICENSE) 开源（Copyright © 2026 [zxy041013](https://github.com/zxy041013)）。欢迎机械工程师生与开发者在遵守协议与保留原创署名的前提下学习、二创或用于专业宣传与教学演示。
