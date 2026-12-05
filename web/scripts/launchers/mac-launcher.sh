#!/bin/zsh

set -u
setopt NULL_GLOB

SCRIPT_DIR="$(cd -- "$(dirname -- "$0")" && pwd)"
SOURCE_DIR="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
cd -- "$SOURCE_DIR" || exit 1

APP_NAME="Luoyue MCDevManager"
PORT="${PORT:-3000}"
APP_URL="http://localhost:${PORT}"
HEALTH_URL="${APP_URL}/__luoyue_health"
LABEL="com.luoyue.mcdevmanager.web"
PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST_FILE="$PLIST_DIR/${LABEL}.plist"
LOGS_DIR="$SOURCE_DIR/logs"
LOG_FILE="$LOGS_DIR/server.log"
ERROR_LOG_FILE="$LOGS_DIR/server-error.log"

C_RESET=$'\033[0m'
C_BOLD=$'\033[1m'
C_DIM=$'\033[2m'
C_CYAN=$'\033[36m'
C_GREEN=$'\033[32m'
C_YELLOW=$'\033[33m'
C_RED=$'\033[31m'

NODE_BIN=""
NODE_SOURCE=""
NODE_VERSION=""
SERVER_STATE="stopped"
RUNNING_PID=""
RUNNING_ROOT=""

notify_user() {
  local title="$1"
  local message="$2"
  /usr/bin/osascript -e "display notification \"${message//\"/\\\"}\" with title \"${title//\"/\\\"}\"" >/dev/null 2>&1 || true
}

print_banner() {
  clear 2>/dev/null || true
  print -r -- "${C_CYAN}${C_BOLD}======================================================${C_RESET}"
  print -r -- "${C_CYAN}${C_BOLD}   🌙  Luoyue MCDevManager  ·  macOS 一键启动器${C_RESET}"
  print -r -- "${C_CYAN}${C_BOLD}======================================================${C_RESET}"
  print -r -- ""
}

xml_escape() {
  local value="$1"
  value="${value//&/&amp;}"
  value="${value//</&lt;}"
  value="${value//>/&gt;}"
  value="${value//\"/&quot;}"
  print -r -- "$value"
}

try_node_candidate() {
  local candidate="$1"
  local source_label="$2"
  [ -x "$candidate" ] || return 1
  local version_out major
  version_out="$("$candidate" -p "process.versions.node" 2>/dev/null || true)"
  [ -n "$version_out" ] || return 1
  major="${version_out%%.*}"
  if [[ "$major" == <-> ]] && [ "$major" -ge 22 ]; then
    NODE_BIN="$candidate"
    NODE_VERSION="v${version_out}"
    NODE_SOURCE="$source_label"
    return 0
  fi
  return 1
}

find_node() {
  local candidate
  for candidate in \
    "$SOURCE_DIR"/.runtime/node/node-v*-darwin-*/bin/node \
    "$SOURCE_DIR"/.runtime/node/*/bin/node \
    "$SOURCE_DIR"/.runtime/node/*/node \
    "$SOURCE_DIR"/.runtime/node/node; do
    if try_node_candidate "$candidate" "内置便携版"; then
      return 0
    fi
  done

  local path_node
  path_node="$(command -v node 2>/dev/null || true)"
  for candidate in \
    "$path_node" \
    "/opt/homebrew/bin/node" \
    "/usr/local/bin/node" \
    "$HOME/.volta/bin/node" \
    "$HOME"/.nvm/versions/node/v*/bin/node \
    "$HOME"/.fnm/node-versions/v*/installation/bin/node; do
    [ -n "$candidate" ] || continue
    if try_node_candidate "$candidate" "系统 Node.js"; then
      return 0
    fi
  done

  return 1
}

find_npm() {
  local node_dir npm_bin
  node_dir="$(dirname -- "$NODE_BIN")"
  if [ -x "$node_dir/npm" ]; then
    print -r -- "$node_dir/npm"
    return 0
  fi
  npm_bin="$(command -v npm 2>/dev/null || true)"
  if [ -n "$npm_bin" ] && [ -x "$npm_bin" ]; then
    print -r -- "$npm_bin"
    return 0
  fi
  for npm_bin in "/opt/homebrew/bin/npm" "/usr/local/bin/npm"; do
    if [ -x "$npm_bin" ]; then
      print -r -- "$npm_bin"
      return 0
    fi
  done
  return 1
}

clear_quarantine() {
  if [ -d "$SOURCE_DIR/.runtime" ]; then
    /usr/bin/xattr -dr com.apple.quarantine "$SOURCE_DIR/.runtime" >/dev/null 2>&1 || true
  fi
}

check_server_state() {
  SERVER_STATE="stopped"
  RUNNING_PID=""
  RUNNING_ROOT=""

  local health
  health="$(/usr/bin/curl -fsS --max-time 2 "$HEALTH_URL" 2>/dev/null || true)"
  if [ -z "$health" ]; then
    if /usr/sbin/lsof -tiTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
      SERVER_STATE="running_other"
    fi
    return 0
  fi

  local parsed
  if [ -n "$NODE_BIN" ]; then
    parsed="$(HEALTH_JSON="$health" TARGET_ROOT="$SOURCE_DIR" "$NODE_BIN" -e '
      const fs = require("node:fs");
      try {
        const d = JSON.parse(process.env.HEALTH_JSON || "{}");
        if (!d.ok) process.exit(0);
        const norm = (p) => { try { return fs.realpathSync(p); } catch { return String(p || "").replace(/\/+$/, ""); } };
        const same = d.root && norm(d.root) === norm(process.env.TARGET_ROOT);
        console.log(`${same ? "running_here" : "running_other"}|${d.pid || ""}|${d.root || ""}`);
      } catch {}
    ' 2>/dev/null || true)"
  fi

  if [ -n "$parsed" ]; then
    SERVER_STATE="${parsed%%|*}"
    local rest="${parsed#*|}"
    RUNNING_PID="${rest%%|*}"
    RUNNING_ROOT="${rest#*|}"
  elif [[ "$health" == *"\"ok\":true"* ]]; then
    SERVER_STATE="running_other"
  fi
}

autostart_status() {
  if [ -f "$PLIST_FILE" ] && grep -Fq "$SOURCE_DIR" "$PLIST_FILE" 2>/dev/null; then
    print -r -- "enabled"
  elif [ -f "$PLIST_FILE" ]; then
    print -r -- "other"
  else
    print -r -- "disabled"
  fi
}

stop_existing_server() {
  local uid
  uid="$(/usr/bin/id -u)"
  /bin/launchctl bootout "gui/${uid}" "$PLIST_FILE" >/dev/null 2>&1 || true
  /bin/launchctl remove "$LABEL" >/dev/null 2>&1 || true
  /bin/launchctl unload "$PLIST_FILE" >/dev/null 2>&1 || true

  local pid
  for pid in $(/usr/sbin/lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null); do
    [ -n "$pid" ] && /bin/kill -TERM "$pid" >/dev/null 2>&1 || true
  done

  local i
  for i in {1..20}; do
    if ! /usr/sbin/lsof -tiTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.2
  done

  for pid in $(/usr/sbin/lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null); do
    [ -n "$pid" ] && /bin/kill -KILL "$pid" >/dev/null 2>&1 || true
  done
}

write_launch_agent() {
  mkdir -p "$PLIST_DIR" "$LOGS_DIR"
  local node_dir env_path
  node_dir="$(dirname -- "$NODE_BIN")"
  env_path="${node_dir}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

  cat > "$PLIST_FILE" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key>
    <string>${LABEL}</string>
    <key>ProgramArguments</key>
    <array>
      <string>$(xml_escape "$NODE_BIN")</string>
      <string>$(xml_escape "$SOURCE_DIR/standalone-server.mjs")</string>
    </array>
    <key>EnvironmentVariables</key>
    <dict>
      <key>HOST</key>
      <string>loopback</string>
      <key>PORT</key>
      <string>$(xml_escape "$PORT")</string>
      <key>PATH</key>
      <string>$(xml_escape "$env_path")</string>
    </dict>
    <key>WorkingDirectory</key>
    <string>$(xml_escape "$SOURCE_DIR")</string>
    <key>RunAtLoad</key>
    <true/>
    <key>StandardOutPath</key>
    <string>$(xml_escape "$LOG_FILE")</string>
    <key>StandardErrorPath</key>
    <string>$(xml_escape "$ERROR_LOG_FILE")</string>
  </dict>
</plist>
PLIST
}

wait_server_ready() {
  local i
  for i in {1..60}; do
    check_server_state
    if [ "$SERVER_STATE" = "running_here" ]; then
      return 0
    fi
    sleep 0.5
  done
  return 1
}

ensure_build_ready() {
  if [ -f "$SOURCE_DIR/standalone-server.mjs" ] && [ -f "$SOURCE_DIR/dist/server/index.js" ]; then
    print -r -- "${C_GREEN}[2/4]${C_RESET} 预构建产物已就绪，跳过编译"
    return 0
  fi

  print -r -- "${C_YELLOW}[2/4]${C_RESET} 未检测到预构建产物（源码模式），正在自动安装依赖并构建..."
  local npm_bin
  npm_bin="$(find_npm || true)"
  if [ -z "$npm_bin" ]; then
    print -r -- "${C_RED}[错误]${C_RESET} 未找到 npm，无法从源码构建。请安装 Node.js 22+ 或下载完整整合包。"
    return 1
  fi

  local node_dir
  node_dir="$(dirname -- "$NODE_BIN")"
  export PATH="${node_dir}:$PATH"

  if [ ! -d "$SOURCE_DIR/node_modules" ]; then
    print -r -- "${C_DIM}      正在执行 npm install（首次约需 1-2 分钟）...${C_RESET}"
    "$npm_bin" install || return 1
  fi

  print -r -- "${C_DIM}      正在构建应用...${C_RESET}"
  "$NODE_BIN" "$SOURCE_DIR/scripts/vinext-runner.mjs" build || return 1
  print -r -- "${C_GREEN}[2/4]${C_RESET} 源码构建完成"
  return 0
}

start_and_register_autostart() {
  local open_browser="${1:-1}"
  print -r -- "${C_CYAN}[1/4]${C_RESET} 运行环境：${NODE_VERSION}（${NODE_SOURCE}）"

  if ! ensure_build_ready; then
    return 1
  fi

  print -r -- "${C_CYAN}[3/4]${C_RESET} 正在配置后台常驻与开机自启（LaunchAgent）..."
  stop_existing_server
  write_launch_agent

  local uid
  uid="$(/usr/bin/id -u)"
  /bin/launchctl bootstrap "gui/${uid}" "$PLIST_FILE" >/dev/null 2>&1 || /bin/launchctl load "$PLIST_FILE" >/dev/null 2>&1 || true
  /bin/launchctl kickstart -k "gui/${uid}/${LABEL}" >/dev/null 2>&1 || /bin/launchctl start "$LABEL" >/dev/null 2>&1 || true

  print -r -- "${C_CYAN}[4/4]${C_RESET} 正在等待本地服务就绪（${APP_URL}）..."
  if wait_server_ready; then
    print -r -- ""
    print -r -- "${C_GREEN}${C_BOLD}[✓] 后台服务已启动！${C_RESET}  地址：${C_BOLD}${APP_URL}${C_RESET}  （PID: ${RUNNING_PID}）"
    print -r -- "${C_GREEN}${C_BOLD}[✓] 已开启开机自启！${C_RESET}  以后无需再点启动器，直接打开浏览器访问 ${C_BOLD}${APP_URL}${C_RESET} 即可。"
    print -r -- "${C_DIM}[i] 如需重启、停止服务或取消开机自启，再次双击「启动-macOS.command」即可。${C_RESET}"
    if [ "$open_browser" = "1" ]; then
      /usr/bin/open "$APP_URL" >/dev/null 2>&1 || true
    fi
    notify_user "$APP_NAME" "后台服务已启动，以后可直接打开浏览器访问 $APP_URL"
    return 0
  fi

  print -r -- ""
  print -r -- "${C_RED}${C_BOLD}[✗] 后台服务启动超时。${C_RESET}"
  if [ -f "$ERROR_LOG_FILE" ]; then
    print -r -- "${C_DIM}--- 最近错误日志 ($ERROR_LOG_FILE) ---${C_RESET}"
    tail -n 20 "$ERROR_LOG_FILE" 2>/dev/null || true
  fi
  return 1
}

uninstall_autostart() {
  stop_existing_server
  rm -f "$PLIST_FILE"
  print -r -- "${C_GREEN}[✓] 已停止后台服务并取消开机自启。${C_RESET}"
  notify_user "$APP_NAME" "已停止后台服务并取消开机自启"
}

show_interactive_menu() {
  while true; do
    check_server_state
    local as_state as_label state_label
    as_state="$(autostart_status)"
    if [ "$as_state" = "enabled" ]; then
      as_label="${C_GREEN}已开启（开机后浏览器可直开）${C_RESET}"
    elif [ "$as_state" = "other" ]; then
      as_label="${C_YELLOW}指向其他目录（建议选 2 刷新）${C_RESET}"
    else
      as_label="${C_YELLOW}未开启${C_RESET}"
    fi

    if [ "$SERVER_STATE" = "running_here" ]; then
      state_label="${C_GREEN}运行中 (PID: ${RUNNING_PID})${C_RESET}"
    else
      state_label="${C_YELLOW}未运行${C_RESET}"
    fi

    print_banner
    print -r -- "  服务状态：${state_label}"
    print -r -- "  访问地址：${C_BOLD}${APP_URL}${C_RESET}"
    print -r -- "  开机自启：${as_label}"
    print -r -- "  运行环境：${NODE_VERSION}（${NODE_SOURCE}）"
    print -r -- "  源文件夹：${C_DIM}${SOURCE_DIR}${C_RESET}"
    print -r -- ""
    print -r -- "  ${C_BOLD}[1]${C_RESET} 直接打开浏览器 (${APP_URL})  ${C_DIM}← 直接回车默认选此项${C_RESET}"
    print -r -- "  ${C_BOLD}[2]${C_RESET} 重启后台服务并刷新开机自启"
    print -r -- "  ${C_BOLD}[3]${C_RESET} 停止后台服务（保留开机自启）"
    print -r -- "  ${C_BOLD}[4]${C_RESET} 停止后台服务并取消开机自启"
    print -r -- "  ${C_BOLD}[5]${C_RESET} 在访达中打开日志目录"
    print -r -- "  ${C_BOLD}[0]${C_RESET} 退出"
    print -r -- ""
    printf "请输入选项 [1]: "
    local choice=""
    read -r choice || break
    choice="${choice:-1}"
    print -r -- ""

    case "$choice" in
      1)
        if [ "$SERVER_STATE" != "running_here" ]; then
          start_and_register_autostart 1 || true
        else
          /usr/bin/open "$APP_URL" >/dev/null 2>&1 || true
          print -r -- "${C_GREEN}[✓] 已在浏览器中打开 ${APP_URL}${C_RESET}"
        fi
        sleep 1
        exit 0
        ;;
      2)
        start_and_register_autostart 1 || true
        printf "\n按回车键返回菜单..."
        read -r _ || true
        ;;
      3)
        stop_existing_server
        print -r -- "${C_GREEN}[✓] 已停止后台服务（下次开机仍会自动启动）。${C_RESET}"
        printf "\n按回车键返回菜单..."
        read -r _ || true
        ;;
      4)
        uninstall_autostart
        printf "\n按回车键返回菜单..."
        read -r _ || true
        ;;
      5)
        mkdir -p "$LOGS_DIR"
        /usr/bin/open "$LOGS_DIR" >/dev/null 2>&1 || true
        print -r -- "${C_GREEN}[✓] 已在访达中打开日志目录：${LOGS_DIR}${C_RESET}"
        sleep 1
        ;;
      0|q|Q)
        exit 0
        ;;
      *)
        print -r -- "${C_YELLOW}无效选项，请输入 0-5。${C_RESET}"
        sleep 1
        ;;
    esac
  done
}

# ---- Main Entry ----
clear_quarantine
print_banner

if ! find_node; then
  print -r -- "${C_RED}${C_BOLD}[✗] 未检测到可用的 Node.js 22+ 环境。${C_RESET}"
  print -r -- ""
  print -r -- "如果你使用的是 Intel 芯片 Mac 或从 GitHub 源码运行，请先安装 Node.js 22 LTS："
  print -r -- "  ${C_BOLD}https://nodejs.org/${C_RESET}"
  print -r -- ""
  printf "是否立即在浏览器中打开 Node.js 下载页？[Y/n]: "
  read -r open_dl || true
  if [[ -z "${open_dl:-}" || "$open_dl" =~ ^[Yy]$ ]]; then
    /usr/bin/open "https://nodejs.org/" >/dev/null 2>&1 || true
  fi
  exit 1
fi

check_server_state
if [ "$SERVER_STATE" = "running_here" ]; then
  show_interactive_menu
  exit 0
fi

if start_and_register_autostart 1; then
  print -r -- ""
  print -r -- "${C_DIM}此窗口将在 2 秒后自动结束，后台服务会持续运行...${C_RESET}"
  sleep 2
  exit 0
else
  print -r -- ""
  printf "按回车键退出..."
  read -r _ || true
  exit 1
fi
