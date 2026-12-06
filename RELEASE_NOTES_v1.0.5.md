全平台迎来 **多账号历史保留与快速切换** 更新！本次为独立新版本发布，**历史版本（如 [`v1.0.4`](https://github.com/yueluo865-bit/Luoyue-MCDevManager/releases/tag/v1.0.4)）已完整保留**，可随时在 [Releases 列表](https://github.com/yueluo865-bit/Luoyue-MCDevManager/releases) 查看与回退。

## 下载对应平台安装包

| 平台 | 推荐安装包 | 大小 | 说明 |
| :--- | :--- | :---: | :--- |
| **macOS（M 系列芯片）** | `Luoyue-MCDevManager-macOS-arm64-v1.0.5.dmg` | 164.0 MB | Apple Silicon M 系列芯片原生包，支持多账号快速切换、原生官方登录窗口与内置 7-Zip / FFmpeg |
| **Windows（Intel / AMD 64 位）** | `Luoyue-MCDevManager-Windows-x64-v1.0.5.zip` | 178.6 MB | 免安装绿色版，解压到本地磁盘后双击 `Luoyue MCDevManager.exe` |
| **Windows（ARM64 / Mac 虚拟机）** | `Luoyue-MCDevManager-Windows-arm64-v1.0.5.zip` | 178.7 MB | 原生 ARM64 构建，专为 Apple Silicon Mac 上的 Parallels / VMware Windows 11 虚拟机与骁龙本优化 |
| **Android（手机 / 平板）** | `Luoyue-MCDevManager-Android-v2.1.0.apk` | 3.23 MB | `versionCode=13`，同签名直接覆盖安装（保留已下载的 66 MB Chunker 运行库）；支持多账号历史切换与 Chunker 存档转换 |
| **Web 本地开源版（全平台）** | `Luoyue-MCDevManager-Web-v1.0.5.zip` | 165.3 MB | 内置便携 Node.js，解压后双击脚本在浏览器 `http://localhost:3000` 打开 |

## v1.0.5 更新日志

### 1. 全平台新增：多账号历史保留与快速切换
- **登录界面最近登录账号列表**：成功登录（官方窗口 / Cookie 登录）后自动将账号保存到本机历史列表（最多保留 12 个，同账号重新登录自动更新会话并置顶去重）。展示头像（加载失败自动回退彩色首字徽标）、开发者昵称、账号标识、最近登录时间、登录方式与「上次登录」标记。
- **点击一键快速切换**：在登录界面直接选择任意历史账号即可自动校验并切换进入对应工作台；**点击顶部「切换 / 退出账号」不会清除历史记录**，方便在多个开发者账号间来回切换。
- **工作台内也能切换**：点击侧边栏头像打开「账号中心 → 个人信息」，底部新增「本机已保存账号」卡片，支持在应用内一键切换其他账号或跳转登录新账号。
- **完整隔离防串号**：切换账号时自动清空全部前端状态、在途请求并重建工作台实例；服务端数据缓存按会话哈希严格隔离。
- **状态管理与过期提示**：若某历史账号的官方 Cookie 已失效，切换时会自动标为「已过期」并保留记录，方便重新登录或点击 `×` 单独移除；列表右上角支持一键「清空」（内联「确认清空 / 取消」防误触）。
- **老版本无感继承**：从 `v1.0.4` 覆盖升级后，当前已登录的账号会自动补录进历史列表，无需手动重登。
- **本机安全存储**：
  - **Web / macOS / Windows 桌面端**：仅保存在本机用户私有应用数据目录的 `saved-accounts.json`（Unix `0600` 权限，版本升级与清理缓存均不丢失），接口严格限制 `localhost` 同源访问，原始 `NTES_SESS` 凭据永不返回给前端脚本，延续 HttpOnly 会话隔离。
  - **Android 端（v2.1.0）**：保存在应用私有 `SharedPreferences` 中，同签名覆盖安装及清理缓存均完整保留。

### 2. 界面细节与彩蛋
- **设置 → 杂项信息（作者与开源信息）**：新增作者小彩蛋插图卡片（深浅色自适应）。
- **存档转换提示微调**：移除拖拽上传提示文本中多余的反引号字符。
- **全套 90 项单元测试通过**（新增 6 项多账号去重、权限、并发写入与安全脱敏测试）。

### 3. Android 端（v2.1.0）继承修复
- 完整包含 `v2.0.10` 的 `android:allowNativeHeapPointerTagging="false"` 与 `android:memtagMode="off"` 清单配置，修复 OpenJDK 17 在 Android 11–15 / MagicOS 等 ARM64 设备上的 `Pointer tag was truncated` 崩溃。
- 同签名覆盖安装 `v2.0.x` 时，已按需下载的 OpenJDK 17（36 MB）与 Chunker CLI 1.21.0（30 MB）完整保留，无需重复下载。

## 安装提示

- **macOS**：拖入「应用程序」后，如系统提示“已损坏 / 无法验证开发者”，终端运行一次：
  ```bash
  xattr -cr "/Applications/Luoyue MCDevManager.app"
  ```
- **Windows**：请先解压到本地磁盘路径（如 `D:\Luoyue-MCDevManager`）后再启动，避免直接从压缩包或虚拟机网络共享路径运行。
- **Android**：直接覆盖安装 `Luoyue-MCDevManager-Android-v2.1.0.apk` 即可保留登录状态与已下载的 Chunker 引擎。

## SHA-256 校验值

```text
f201595729c6687f9d77cca964e6da31e48f88954f1be9c21fbb83eebff1471f  Luoyue-MCDevManager-macOS-arm64-v1.0.5.dmg
e92027b59e83c24c2ae07addf9361b43074fbc50ee07adcb2a73b2d10a1a4582  Luoyue-MCDevManager-Windows-x64-v1.0.5.zip
32728768923277b14097aed5a343f4434f728bf65622c5c85968e4e3ee2ce474  Luoyue-MCDevManager-Windows-arm64-v1.0.5.zip
5b77b43a48bf2a844240a7f99aa41a1613682585bc590402432518b6f36f9e10  Luoyue-MCDevManager-Android-v2.1.0.apk
0d68a021762357d332d727707d3019df6ae4a997f8e46fb72ac0f963baa36379  Luoyue-MCDevManager-Web-v1.0.5.zip
```
