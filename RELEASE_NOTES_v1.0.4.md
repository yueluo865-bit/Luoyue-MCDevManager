面向《我的世界》中国版（网易我的世界开发者平台）创作者的一站式跨平台开发与运营工作台，支持 **macOS、Windows（x64 / ARM64）、Android（手机/平板）与 Web 本地版**，100% 纯本机运行。

## 下载对应平台安装包

| 平台 | 推荐安装包 | 大小 | 说明 |
| :--- | :--- | :---: | :--- |
| **macOS（M 系列芯片）** | `Luoyue-MCDevManager-macOS-arm64-v1.0.4.dmg` | 163 MB | Apple Silicon M 系列芯片原生包，内置 7-Zip / FFmpeg 与原生官方登录窗口 |
| **Windows（Intel / AMD 64 位）** | `Luoyue-MCDevManager-Windows-x64-v1.0.4.zip` | 178 MB | 免安装绿色版，解压到本地磁盘后双击 `Luoyue MCDevManager.exe` |
| **Windows（ARM64 / Mac 虚拟机）** | `Luoyue-MCDevManager-Windows-arm64-v1.0.4.zip` | 178 MB | 原生 ARM64 构建，专为 Apple Silicon Mac 上的 Parallels / VMware Windows 11 虚拟机与骁龙本优化 |
| **Android（手机 / 平板）** | `Luoyue-MCDevManager-Android-v2.0.10.apk` | 3.2 MB | 完整移动端体验：支持按需下载 Chunker 存档转换引擎、全新竖屏邮件主从阅读、扫码/短信登录与本地定位天气 |
| **Web 本地开源版（全平台）** | `Luoyue-MCDevManager-Web-v1.0.0.zip` | 165 MB | 内置便携 Node.js，解压后双击脚本在浏览器 `http://localhost:3000` 打开 |

## 本版本核心亮点

- **全平台统一品牌与桌面原生架构**：统一命名为 `Luoyue MCDevManager`；桌面端采用主进程内置服务零拷贝启动（<200ms），新增原生 **Windows ARM64** 与 **macOS Apple Silicon** 打包，修复 Windows 虚拟机启动与共享目录沙盒兼容问题。
- **原生官方登录自动回跳**：修复 macOS / Windows 官方登录弹窗登录完成后自动关闭并回传会话。
- **实时/周期联大订单全量防漏单**：自动合并官方摘要接口可能遗漏的 `pri_type=6` 联机大厅作品，修复同作品重复订单误去重逻辑，并通过全部 83 项单元测试。
- **界面与工具体验升级**：
  - **资源发布**：重构三行式清爽搜索/视图切换/资源类型/发布状态筛选栏，窄屏不再错位换行。
  - **自测打包**：新增无 7-Zip 环境一键自动下载部署便携版 7-Zip（带实时进度条）。
  - **界面外观**：修复深浅模式实时预览偶发弹回系统主题的问题，支持 7 套设计风格 + 5 套苹果主题色。
  - **评论反馈**：修复点击顶部刷新后评论区清空、需手动再次点击“刷新互动”的问题，现已自动保留并联动刷新评论与反馈。
  - **Android 端（v2.0.10）**：
    - **按需下载 Chunker 存档转换（安装包体积基本不变）**：内置 16 KB 页对齐 ARM64 原生启动库 `libchunker_jvm.so` 与独立 `:chunker` 进程（直接调用 `libjvm.so` 的 `JNI_CreateJavaVM`、`BIND_IMPORTANT | BIND_ABOVE_CLIENT` 前台绑定、`IBinder.linkToDeath()` 精准监听存活，并在 `AndroidManifest.xml` 关闭 Android 11+ ARM64 堆指针标记 `allowNativeHeapPointerTagging="false"` 与 `memtagMode="off"`，修复 OpenJDK 17 在 Android 11–15 / MagicOS 等设备上的 `Pointer tag was truncated` 崩溃）；默认不打包运行库，需要时在「存档转换」页自选一键下载（OpenJDK 17 ARM64 ~36 MB + Chunker CLI 1.21.0 ~30 MB，支持 GitHub 官方源 + 镜像回退 + SHA-256 校验）或从手机本地手动导入 `.tar.xz` / `.jar`，支持 `.mcworld` / `.zip` 互转并一键保存到 `下载/Luoyue MCDevManager/`。
    - **手机竖屏邮件 UI 重构**：由上下分屏改为全屏主从视图（全宽邮件列表 + 横向滚动分类胶囊 + 搜索与“仅看未读”同行 → 点击进入全屏正文阅读，带吸顶 `← 返回列表` 顶栏、宽表格横向滚动、深浅色适配与安卓实体/手势返回两步退回）；平板竖屏保持清晰双栏布局。
    - 保留全面竖屏适配、原生定位权限与本地中文城市实时天气。

## 安装提示

- **macOS**：拖入「应用程序」后，如系统提示“已损坏 / 无法验证开发者”，终端运行一次：
  ```bash
  xattr -cr "/Applications/Luoyue MCDevManager.app"
  ```
- **Windows**：请先解压到本地磁盘路径（如 `D:\Luoyue-MCDevManager`）后再启动，避免直接从压缩包或虚拟机网络共享路径运行。

## SHA-256 校验值

```text
64059703ccdd20677233d23e85a708095d6f0616845d0e27e62d1e1f70f42303  Luoyue-MCDevManager-macOS-arm64-v1.0.4.dmg
cda71583f2fe781130cac954a44e0f614a18f77ac7279be192c612a9dcd311ac  Luoyue-MCDevManager-Windows-x64-v1.0.4.zip
0ca666a8fed5b684f8af67d1660ec11444a1f4bccd0618c2ee212da0cbbfb793  Luoyue-MCDevManager-Windows-arm64-v1.0.4.zip
b4208de897436a69fc282cd825a7dd0366ece069925eafca97e90b7f3326f076  Luoyue-MCDevManager-Android-v2.0.10.apk
a4727a05b0434b08c208717d6fc9c013b23c43c3d3af8f686151c61cdccc1b90  Luoyue-MCDevManager-Web-v1.0.0.zip
```
