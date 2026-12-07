全平台统一升级至 **`v2.2.0`**！本次重点带来**全新流金弯月彩蛋萌娃应用图标**与**安卓端偏好设置持久化彻底修复**，并完整延续多账号历史快速切换功能。

本次为独立新版本发布，**所有历史版本（[`v1.0.5`](https://github.com/yueluo865-bit/Luoyue-MCDevManager/releases/tag/v1.0.5)、[`v1.0.4`](https://github.com/yueluo865-bit/Luoyue-MCDevManager/releases/tag/v1.0.4)）均完整保留**，可随时在 [Releases 历史列表](https://github.com/yueluo865-bit/Luoyue-MCDevManager/releases) 查看与回退。

## 下载对应平台安装包

| 平台 | 推荐安装包 | 大小 | 说明 |
| :--- | :--- | :---: | :--- |
| **macOS（M 系列芯片）** | `Luoyue-MCDevManager-macOS-arm64-v2.2.0.dmg` | 164.7 MB | Apple Silicon 原生包，全新 macOS 圆角超椭圆图标（`AppIcon.icns`）、多账号切换、内置 7-Zip / FFmpeg 与原生官方登录窗口 |
| **Windows（Intel / AMD 64 位）** | `Luoyue-MCDevManager-Windows-x64-v2.2.0.zip` | 178.8 MB | 免安装绿色版，已为 `Luoyue MCDevManager.exe` 内嵌全新 7 档高清 `.ico` 图标（16–256px） |
| **Windows（ARM64 / Mac 虚拟机）** | `Luoyue-MCDevManager-Windows-arm64-v2.2.0.zip` | 179.0 MB | 原生 ARM64 构建，专为 Apple Silicon Mac 的 Parallels / VMware Windows 11 虚拟机与骁龙本优化 |
| **Android（手机 / 平板）** | `Luoyue-MCDevManager-Android-v2.2.0.apk` | 3.49 MB | `versionCode=14`，同签名直接覆盖升级 `v2.1.0` / `v2.0.x`（保留已下载的 66 MB Chunker 引擎与历史账号）；修复重启重置设置并换装全新高清自适应图标 |
| **Web 本地开源版（全平台）** | `Luoyue-MCDevManager-Web-v2.2.0.zip` | 165.7 MB | 内置便携 Node.js，更新全部浏览器标签页 / Apple Touch / PWA 高清图标 |

## v2.2.0 更新日志

### 1. 全平台焕新：全新流金弯月萌娃 App 图标
- 融合「设置 → 作者与开源信息」中的专属彩蛋角色与 **落月（Luoyue）** 主题，以 2× 超采样重绘全平台图标：
  - 深邃星夜靛蓝渐变底 + 发光香槟金弯月 + 暖色边缘光晕人物主体（完整保留「哈？」手绘彩蛋与无遮挡人物造型）。
  - **左上角**无框纯流金 **`DEV`** 立体字标 + 蓝绿渐变细短横，**右上角**暗色磨砂玻璃三色统计胶囊，与顶部左右呼应、底部画面清爽通透。
- **全端原生适配**：
  - **macOS**：重新生成 10 档 Retina `AppIcon.icns` 与 `icon-mac-1024.png`（标准苹果圆角安全边距与柔和阴影）。
  - **Windows**：重制 `16 / 24 / 32 / 48 / 64 / 128 / 256px` 多分辨率 PNG-in-ICO `app.ico` 并注入可执行文件。
  - **Android**：升级为 `432×432` 高清 Adaptive Icon（`drawable-nodpi/ic_launcher_bg.png` + `ic_launcher_fg.png`），安全区校准适配荣耀 MagicOS / 小米 / 三星 / Pixel 的圆角矩形、方圆与纯圆桌面图标，同时补齐 `mdpi`–`xxxhdpi` 5 档传统图标，告别旧版锯齿图标。
  - **Web / PWA**：同步更新浏览器标签页图标、`apple-touch-icon.png` 与 `152`–`512px` 全套 PWA 图标。

### 2. 安卓端重点修复：保存设置后重启不再重置
- **根因定位**：旧版 `LocalAssetServer` 每次冷启动使用 `ServerSocket(0)` 分配随机端口，导致 WebView 页面源（`http://127.0.0.1:<随机端口>`）每次变化，`localStorage` 每次打开都是空的。
- **双重持久化保障**：
  1. **固定首选端口池**：`LocalAssetServer` 改为优先绑定确定性回环端口 `47281–47300`（启用 `SO_REUSEADDR`），仅全部被占用时才回退随机端口，保持 WebView Origin 稳定。
  2. **原生 `SharedPreferences` 实时镜像（`.commit()` 同步落盘）**：通过 `NetEaseHttpBridge` 将**界面外观风格、苹果主题色、深浅色模式、收益折算比例、是否统计联大商品、节日装饰、自定义工作台标题与快捷回复预设**实时同步到安卓私有 `SharedPreferences`，并在 `index.html` 首屏渲染前同步回填 `localStorage`——即使端口回退、立即划掉后台或清理 WebView 缓存也绝不丢失。
- **顺手修复**：
  - 修正 `android-spa/index.html` 首次启动脚本的默认调色板逻辑（移除无效的 `"blue"` 默认值，与 `lib/ui-style.ts` 保持一致）。
  - 修正安卓本地缓存清理白名单中 `luoyue_festival_decor` 键名分隔符笔误（并保留快捷回复与登录状态提示键）。

### 3. 全平台统一版本号 & 验证
- 将 macOS、Windows x64、Windows ARM64、Android（`versionCode=14`）与 Web 便携版版本号统一至 **`v2.2.0`**。
- 完整保留 `v1.0.5` 新增的**多账号历史保留与快速切换**、设置页彩蛋插图以及 Android `allowNativeHeapPointerTagging="false"` 指针标记崩溃修复。
- **全部 93 项单元测试通过**（新增 3 项安卓预加载恢复、缓存白名单与 PNG 图标魔数校验测试）。

## 安装提示

- **macOS**：拖入「应用程序」后，如系统提示“已损坏 / 无法验证开发者”，终端运行一次：
  ```bash
  xattr -cr "/Applications/Luoyue MCDevManager.app"
  ```
- **Windows**：请先解压到本地磁盘路径（如 `D:\Luoyue-MCDevManager`）后再启动。
- **Android**：同签名直接覆盖安装 `Luoyue-MCDevManager-Android-v2.2.0.apk` 即可保留已下载的 66 MB Chunker 引擎与历史登录账号。

## SHA-256 校验值

```text
ddad4b181ada64d8069cc418ba363647b00041f4c9edbbc2635c481ff06887c5  Luoyue-MCDevManager-macOS-arm64-v2.2.0.dmg
3dc2363f876ea62550b9487eff4630c71067a2c98b285de4d40966d485f2d254  Luoyue-MCDevManager-Windows-x64-v2.2.0.zip
700fe9a865cfefac89188dd79228d6a9f1e21c0878e7c0034c2d11db59552300  Luoyue-MCDevManager-Windows-arm64-v2.2.0.zip
735e2fb497fa7ae064b3a62733eb8f7c0f35b620c91dba5c80d509f993f45c07  Luoyue-MCDevManager-Android-v2.2.0.apk
6ec1a4cbcbecb65ce65c7358f8de2fd6292c610ebafff8f7cdb9b2092da08411  Luoyue-MCDevManager-Web-v2.2.0.zip
```
