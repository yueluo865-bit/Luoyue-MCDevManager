<div align="center">

<img src="./desktop/assets/icon-mac-1024.png" alt="Luoyue MCDevManager" width="112" />

# Luoyue MCDevManager

**面向《我的世界》中国版（网易我的世界开发者平台）创作者的一站式跨平台开发与运营工作台**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20(x64%2FARM64)%20%7C%20Android%20%7C%20Web-0ea5e9.svg)](#快速下载与安装)
[![Privacy](https://img.shields.io/badge/Privacy-100%25%20%E7%BA%AF%E6%9C%AC%E6%9C%BA%E8%BF%90%E8%A1%8C-10b981.svg)](#隐私安全承诺)

[快速下载](#快速下载与安装) · [功能总览](#核心功能图文详解) · [本地创作工具箱](#四大免登本地创作工具箱) · [移动端体验](#移动端体验android-手机--平板) · [从源码构建](#从源码构建) · [常见问题](#常见问题-faq)

</div>

---

**Luoyue MCDevManager** 将网易我的世界开发者后台的**收益核算、实时订单追踪、多模组数据分析、玩家评论快捷回复、PE 资源发布管理、联机大厅商品配置、官方活动报名**与**四大免登本地创作工具（存档转换 Chunker、Studio 自测打包、3D 立体文字、网易素材规范转码）**整合在同一套流畅的界面中。

> [!NOTE]
> 本文档全部配图均基于本地演示账号 **落月（`🌙 Luoyue 🌙`）** 的脱敏模拟数据在 `2× Retina` 高分屏下实机采集，不含任何真实账号凭据或隐私收益信息。

---

## 快速下载与安装

前往本仓库右侧 **[Releases 最新版页面](../../releases/latest)** 下载对应平台安装包，也可在 **[全部历史版本](../../releases)** 中随时回看与下载往期版本（如 `v1.0.5`、`v1.0.4`）：

| 平台版本 | 文件名 | 大小 | 适用设备与特性 |
| :--- | :--- | :---: | :--- |
| **macOS 桌面 App** | `Luoyue-MCDevManager-macOS-arm64-v2.2.0.dmg` | ~164 MB | Apple Silicon（M 系列芯片）Mac；全新流金弯月萌娃图标、多账号快速切换、原生登录窗口与 7-Zip/FFmpeg 引擎 |
| **Windows x64 App** | `Luoyue-MCDevManager-Windows-x64-v2.2.0.zip` | ~179 MB | 标准 Intel / AMD 64 位 Windows 10/11；免安装，解压后双击 `Luoyue MCDevManager.exe` 即用 |
| **Windows ARM64 App** | `Luoyue-MCDevManager-Windows-arm64-v2.2.0.zip` | ~179 MB | **Apple Silicon Mac 上的 Parallels / VMware Windows 11 ARM 虚拟机**及骁龙 ARM 笔记本（原生零转译） |
| **Android 手机/平板 APK** | `Luoyue-MCDevManager-Android-v2.2.0.apk` | ~3.5 MB | Android ARM64 手机与平板；修复重启设置重置、全新自适应图标、多账号快速切换、按需下载 Chunker 存档转换与竖屏邮件 |
| **Web 本地开源版** | `Luoyue-MCDevManager-Web-v2.2.0.zip` | ~166 MB | macOS / Windows / Linux 通用；内置便携 Node.js，双击脚本即可在 `http://localhost:3000` 运行 |

### 安装注意事项

- **macOS**：打开 `.dmg` 将 `Luoyue MCDevManager.app` 拖入「应用程序」文件夹。如遇系统提示“已损坏”或“无法验证开发者”（未签名开源应用正常提示），在终端执行一次：
  ```bash
  xattr -cr "/Applications/Luoyue MCDevManager.app"
  ```
- **Windows**：请先将 `.zip` **解压到本地磁盘目录**（如 `D:\Luoyue-MCDevManager`）后再运行 `Luoyue MCDevManager.exe`。若在 Mac 虚拟机中运行 Windows 11，请优先选择 **`Windows-arm64`** 原生包。
- **Android**：允许“安装未知来源应用”后即可安装；首次进入授予“仅在使用期间允许位置信息”即可在顶栏/抽屉显示当地实时天气。如需在手机上使用 **Chunker 存档转换**（需 64 位 ARM64 设备），可在「存档转换」页自选一键下载运行组件（约 66 MB）或手动导入本地 `.tar.xz` / `.jar`，不下载时安装包仅 3.2 MB。

---

## 核心功能图文详解

### 1. 快速登录、多账号切换与免登直进模式

![登录与免登入口](./docs/images/01-login.png)

- **多账号历史保留与一键快速切换（v1.0.5 新增）**：自动在本机安全保留最近登录过的开发者账号（最多 12 个，按最近使用时间排序并自动去重）；**退出登录不会清空历史记录**，返回登录界面或打开「账号中心 → 个人信息」即可直接点击历史账号快速切换，支持过期状态提示、单条移除与一键清空。Web/桌面端凭据保存在本机用户目录私有文件（`0600` 权限，仅限 `localhost` 同源访问，原始 `NTES_SESS` 不暴露给前端脚本），Android 端保存在应用私有 `SharedPreferences`。
- **网易官方窗口登录（推荐）**：桌面端与 Android 端直接弹出独立官方登录窗口加载 `mcdev.webapp.163.com`，完整支持**账号密码、短信验证与扫码登录**；检测到登录完成后自动关闭窗口并回传会话。
- **Cookie 登录（高级/备用）**：支持粘贴 `NTES_SESS=...` 或完整 Cookie，按 `Ctrl/⌘ + Enter` 校验提交，并内置多平台图文获取教程。
- **免登模式**：点击卡片底部的 **「不登录，仅使用本地杂项工具 → 直接进入」**，无需网易开发者账号，即可离线使用四大本地创作工具。

---

### 2. 工作台总览、周期现金收益与广场榜单

![工作台收益概览与周期现金收益](./docs/images/02-overview.png)

- **三大核心 KPI 卡片**：汇总**本月钻石、昨日钻石、今日实时收益**与折算人民币金额，以蓝/金双色进度条区分**常规模组 vs 联大商品**构成，附带环比上月及 14 日均值涨跌幅。
- **周期现金收益**：按网易开发者结算窗口自动滚动核算**本周期**与**待结算周期**，结合阶梯分成、流水分成返点、模组激励与流水补贴，一键计算税前/含激励/税后参考到手金额，点击 **「查看明细 >」** 可逐作品核对并导出周期 PDF。
- **顶部工具栏**：双击左上角可自定义工作台名（如 `🌙 Luoyue 🌙`）；右侧常驻站内信箱未读角标、实时时钟、本地定位天气胶囊、全局刷新与退出。

![工作台杂项信息与广场作品榜单](./docs/images/02b-square-rank.png)

- **广场作品榜单**：内置 **6 大官方榜单**（手游热门飙升、热搜榜、手游畅销榜、手游免费榜、端游下载榜、端游点赞榜）与 **4 大品类**（模组、地图、材质光影、联机大厅），**自动高亮标记「我的作品」**及排名升降趋势。

---

### 3. 实时收益与订单明细

![实时收益与单作品订单流水](./docs/images/03-realtime.png)

- **按日回溯与全量聚合**：默认查看当日实时收益，也可任选历史日期回看；开启「统计包含联大商品」后完整合并常规模组与全部联机大厅作品内购流水（含多地图联大作品全量补齐防漏单）。
- **单作品逐笔订单**：左侧按收益降序展示出单作品（区分「常规 / 联大」标签），点击任意作品右侧即展示**逐笔玩家订单（玩家 ID、商品、钻石、分成、精确下单时间）**。
- **高清 PDF 导出**：右上角一键导出排版精美的当日收益报表用于团队对账。

---

### 4. 模组分析与多维趋势报告

![模组分析与多维趋势对比](./docs/images/04-analysis.png)

- **自由勾选多模组叠加对比**：支持自定义日期范围，按名称/ID 搜索或按「常规 / 联大」筛选勾选多个作品同图对比。
- **7 大核心维度 + 同类均值参考线**：一键切换 **钻石、金额、下载、购买、日活（DAU）、新增粉丝、人均游玩时长**，并自动绘制官方同类作品均值虚线。
- **Excel & HTML 双格式报告**：一键 **导出 `.xlsx` 表格** 或 **生成离线交互式 HTML 报告**。

---

### 5. 评论反馈与快捷回复

![评论反馈查看与快捷回复](./docs/images/05-comments.png)

- 支持按日期区间筛选，自由切换查看玩家**作品评分评论**与**问题反馈工单**，直观展示星级、类型与回复状态。
- 内置常用回复短语，可一键填充或自定义回复并即时发回官方平台。

---

### 6. PE 资源发布管理

![PE 资源发布管理](./docs/images/06-release.png)

- **三行式清爽筛选栏**：搜索框 + 分组/平铺视图切换独占首行，资源类型与发布状态独立成行，窄屏也整齐不错位。
- **全流程作品管理**：支持新建 PE 资源（含富文本编辑、图片裁切器、折扣与联机房间配置、PC 端同步）、**编辑 / 换包、官方档位调价、申请/取消自测、提交/撤回审核、催促审核（实时显示已审核时长）、定时上架、查看审核反馈记录**及线上效果预览。

---

### 7. 联大商品管理（联机大厅内购配置）

![联大商品作品总览列表](./docs/images/07-lobby-goods.png)

![联大商品仓库与橱窗明细管理](./docs/images/07b-lobby-workspace.png)

- **两级高效管理**：先在作品总览页查看各联机大厅作品的**上架 / 库存 / 总计**，点击 **「管理商品」** 进入仓库商品与橱窗商品工作区。
- 支持自定义商品分组、添加/编辑商品（定价、限购、可见场景、图标/轮播图裁切）、**实现指令一键复制**、批量 **「更新到橱窗」** 以及上架/下架/撤销审核。

---

### 8. 作品活动与官方征集报名

![作品活动列表与报名入口](./docs/images/08-activity.png)

- 实时同步网易官方创作征集与激励计划，按「进行中 / 已结束」筛选，点击 **「立即参与」** 即可在线选择作品、填写介绍并上传图文/视频提交报名。

---

## 四大免登本地创作工具箱

> 以下工具 **100% 纯本机运算、绝不上传外部服务器**，且无需登录网易账号即可直接使用。

### 9. 存档转换（Chunker 开源引擎）

![存档转换 Chunker 工具](./docs/images/09-chunker.png)

- **Java 版 ↔ 基岩版双向互转**：支持拖放 `.zip` / `.tar` / `.mcworld` / `.mctemplate`，并支持**本地路径直读（大存档零拷贝秒开）**。
- 三步式向导配置目标版本、方块映射与维度裁剪；若本机缺少 Java 17 / Chunker CLI，支持一键自动部署便携运行环境。

---

### 10. 自测打包（Studio 规范封装 + 7-Zip 一键部署）

![自测打包工具](./docs/images/10-selftest.png)

- 拖入或本地直选 `.zip` / `.mcworld` / `.mcaddon` / `.mcpack`，自动识别 **地图 / 模组 / 材质光影** 并按 Windows Studio 规范生成 `Cpp_*` 自测包。
- 自动同步工程 UUID 与行为包/资源包 `manifest.json` 依赖引用，内置独立 **「UUID 生成器」**，打包后可直接一键交接至「资源发布」。
- 桌面端已内置 7-Zip；若 Web 环境缺少 7-Zip，界面支持**一键自动下载并部署便携版 7-Zip**（实时进度条）。

---

### 11. 立体文字（3D 方块标题生成器）

![立体文字 3D 方块标题生成器](./docs/images/11-cube3d.png)

- 源自 EaseCation 开源项目，基于 Three.js WebGL 实时渲染多行 3D Minecraft 风格立体字，支持鼠标旋转/缩放/平移。
- **离线内置 7 款精选字体 + 支持导入本地 TTF/OTF**，细调文字、材质、高光与位姿，一键导出**自动裁切白边的透明 PNG、1080P PNG、`.GLB`、`.OBJ`、`.STL`**。

---

### 12. 素材调整（网易规范转码与裁剪）

![素材调整工具](./docs/images/12-media-studio.png)

- 内置 FFmpeg 离线引擎，支持最大 500 MB 图片与视频的纯本地转码与压缩。
- 内置网易上传一键规范：**1000×1000 作品图标、1920×1080 16:9 宣传图、联大 250×250 / 400×225 商城图、H.264+AAC ≤50MB 宣传视频**及精准视频时间裁剪。

---

## 消息中心、账号中心与外观定制

### 13. 网易官方站内信箱

![网易官方站内信箱](./docs/images/13-mailbox.png)

- 未读红点提醒、5 大官方分类筛选、标题搜索、仅看未读、净化富文本阅读及一键「全部已读 / 清理已读」。

### 14. 开发者账号中心

![开发者账号中心](./docs/images/14-account-center.png)

- 一览未提现余额、实名/银行卡/企业资质与信用分；**银行卡号、手机号、企业主体默认自动脱敏打码**（按需点击展开），并内置**历史官方结算账单、提现申请、异常申诉与等级违规自查**。

### 15. 偏好设置与 7 套界面外观风格

![偏好设置与界面外观](./docs/images/15-settings-appearance.png)

- **基本功能**：联大商品统计开关、自定义金额折算比例、本机缓存占用查询与一键清理。
- **界面外观（实时预览，取消自动还原）**：浅色 / 深色 / 跟随系统；**7 套设计语言体系**（macOS 苹果、Windows 11、Windows 7 Aero、Material You、新粗野主义、专业金融终端、Minecraft 方块 MC 专属）+ **5 套苹果主题色调** + **四季节日彩蛋开关**。

---

## 移动端体验（Android 手机 & 平板）

<div align="center">
<table>
  <tr>
    <td align="center" width="38%">
      <img src="./docs/images/16-mobile-portrait.png" alt="Android 手机竖屏工作台" width="280" /><br/>
      <sub><b>Android 手机竖屏</b>：底部原生导航栏 + 完整收益卡片 + 抽屉实时定位天气</sub>
    </td>
    <td align="center" width="62%">
      <img src="./docs/images/17-tablet-portrait.png" alt="Android 平板竖屏工作台" width="440" /><br/>
      <sub><b>Android 平板竖屏</b>：顶栏实时定位天气 + 多列卡片 + 完整未阉割大屏体验</sub>
    </td>
  </tr>
</table>
</div>

- 原生官方窗口扫码/短信登录、**按需下载 Chunker 存档转换（独立 `:chunker` 进程，支持一键下载或本地导入，基础 APK 仅 3.2 MB）**、手机竖屏全屏主从式官方邮件阅读（支持宽表格横向滚动与手势返回）、本地定位中文城市天气与系统下载目录直存。

---

## 仓库目录结构

```text
Luoyue-MCDevManager/
├── web/                  # 核心 Web 应用（React + Vite/vinext + Next App Router API + Android SPA 构建配置）
├── desktop/              # macOS & Windows (x64 / ARM64) Electron 桌面端壳工程与打包脚本
├── android/              # Android 原生 WebView 宿主与本地 HTTPS 代理桥（Java + aapt2/d8 构建脚本）
├── docs/images/          # 使用指南高清 2× Retina 配图（19 张）
├── RELEASE_NOTES_v1.0.4.md
├── THIRD-PARTY-NOTICES.md
└── LICENSE
```

## 从源码构建

### 1. 本地运行 Web 版
```bash
cd web
npm install
npm run dev      # 开发模式：http://localhost:3000
npm run build    # 生产构建
npm test         # 运行单元测试
```

### 2. 构建 macOS / Windows 桌面 App
```bash
cd desktop
node tools/build-desktop.mjs
```
> 可通过环境变量 `LUOYUE_WEB_DIR` 与 `LUOYUE_RELEASE_DIR` 自定义源码与输出目录。

### 3. 构建 Android APK
需提前安装 JDK 17、Android SDK（`build-tools/34.0.0`、`platforms/android-34`）与 Android NDK（如 `ndk;26.3.11579264`，用于编译 16 KB 页对齐的 `libchunker_jvm.so`）：
```bash
cd android
KEYSTORE_PASS="your-keystore-password" ./build-apk.sh
```

---

## 隐私安全承诺

- **零远程中转服务器**：本软件不含任何自有云端业务后端，所有网易开发者平台接口均由本机进程直连官方域名。
- **登录态严格隔离**：会话凭据仅保存在本机 `HttpOnly` Cookie 或本机应用私有存储，绝不上传至任何第三方。
- **素材纯本地处理**：存档转换、自测打包、3D 文字与音视频素材转码 100% 在本机完成，保护未发布作品与资产安全。

---

## 常见问题 FAQ

<details>
<summary><b>为什么部分联机大厅作品的当日收益没有显示？</b></summary>

请前往左下角 **「偏好设置 → 基本功能」** 确认已开启 **「统计包含联大商品」** 开关并刷新。`v1.0.4`（Android `v2.0.4`）起已内置全量 `pri_type=6` 联机大厅作品自动补全逻辑，即使官方摘要接口遗漏也能准确拉取订单。
</details>

<details>
<summary><b>在 Apple Silicon Mac 的 Windows 11 虚拟机中双击 Windows 版打不开？</b></summary>

Apple Silicon Mac 上的 Parallels / VMware Windows 11 虚拟机属于 ARM64 架构，请下载 **`Luoyue-MCDevManager-Windows-arm64-v1.0.4.zip`** 原生包，并先解压到本地磁盘（如 `C:\` 或 `D:\`）后再运行 `Luoyue MCDevManager.exe`。
</details>

<details>
<summary><b>自测打包提示缺少 7-Zip 环境怎么办？</b></summary>

桌面 App 已内置 7-Zip；若在 Web 版提示缺少环境，点击自测打包页面顶部的 **「自动下载并部署 7-Zip」** 按钮即可自动完成下载配置。
</details>

---

## 开源许可与致谢

本项目自身源码采用 [MIT License](./LICENSE) 开源；发行包中附带的第三方运行库、开源引擎（Chunker、7-Zip、FFmpeg、Node.js）与字体遵循各自原有许可协议，详见 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。
