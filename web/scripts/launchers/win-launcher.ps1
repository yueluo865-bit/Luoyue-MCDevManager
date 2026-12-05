param(
  [switch]$SilentStart,
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"

try {
  [Console]::InputEncoding = [System.Text.Encoding]::UTF8
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
} catch {
  # Ignore when no console is attached (e.g. -WindowStyle Hidden)
}

$ScriptDir = $PSScriptRoot
$SourceRoot = Split-Path -Parent (Split-Path -Parent $ScriptDir)
Set-Location -LiteralPath $SourceRoot

$Port = if ($env:PORT -and $env:PORT -match '^\d+$') { [int]$env:PORT } else { 3000 }
$AppUrl = "http://localhost:$Port"
$HealthUrl = "$AppUrl/__luoyue_health"
$LogsDir = Join-Path $SourceRoot "logs"
$ServerLog = Join-Path $LogsDir "server.log"
$ServerErrLog = Join-Path $LogsDir "server-error.log"
$LauncherLog = Join-Path $LogsDir "launcher.log"
$RuntimeDir = Join-Path $SourceRoot ".runtime"
$PidFile = Join-Path $RuntimeDir "server.pid"
$StartupDir = [Environment]::GetFolderPath("Startup")
$StartupVbs = Join-Path $StartupDir "MCDevManager-Web-AutoStart.vbs"
$LegacyTaskNames = @("Luoyue MCDevManager Web", "MCDevManager Web")

New-Item -ItemType Directory -Force -Path $LogsDir | Out-Null

function Write-LauncherLog {
  param([string]$Message)
  try {
    $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $Message"
    Add-Content -LiteralPath $LauncherLog -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
  } catch {}
}

function Show-Banner {
  if ($SilentStart) { return }
  try { Clear-Host } catch {}
  Write-Host "======================================================" -ForegroundColor Cyan
  Write-Host "    Luoyue MCDevManager  ·  Windows 一键启动器" -ForegroundColor Cyan
  Write-Host "======================================================" -ForegroundColor Cyan
  Write-Host ""
}

function Normalize-PathKey {
  param([string]$InputPath)
  if ([string]::IsNullOrWhiteSpace($InputPath)) { return "" }
  try {
    return ([System.IO.Path]::GetFullPath($InputPath)).TrimEnd('\', '/').ToLowerInvariant()
  } catch {
    return $InputPath.Trim().TrimEnd('\', '/').ToLowerInvariant()
  }
}

function Get-NodeInfo {
  param([string]$NodeExe, [string]$SourceLabel)
  if ([string]::IsNullOrWhiteSpace($NodeExe) -or -not (Test-Path -LiteralPath $NodeExe)) {
    return $null
  }
  try {
    $ver = (& $NodeExe -p "process.versions.node" 2>$null)
    if (-not $ver) { return $null }
    $verText = ($ver | Select-Object -First 1).ToString().Trim()
    $major = [int]($verText.Split('.')[0])
    if ($major -ge 22) {
      return @{
        Path    = $NodeExe
        Version = "v$verText"
        Source  = $SourceLabel
      }
    }
  } catch {}
  return $null
}

function Find-NodeRuntime {
  $bundledRoot = Join-Path $RuntimeDir "node"
  if (Test-Path -LiteralPath $bundledRoot) {
    $bundledCandidates = Get-ChildItem -LiteralPath $bundledRoot -Filter "node.exe" -Recurse -File -ErrorAction SilentlyContinue |
      Sort-Object FullName -Descending
    foreach ($file in $bundledCandidates) {
      $info = Get-NodeInfo -NodeExe $file.FullName -SourceLabel "内置便携版"
      if ($info) { return $info }
    }
  }

  $systemCandidates = New-Object System.Collections.Generic.List[string]
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { $systemCandidates.Add($cmd.Source) }
  $cmd2 = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd2 -and $cmd2.Source) { $systemCandidates.Add($cmd2.Source) }
  if ($env:ProgramFiles) { $systemCandidates.Add((Join-Path $env:ProgramFiles "nodejs\node.exe")) }
  if (${env:ProgramFiles(x86)}) { $systemCandidates.Add((Join-Path ${env:ProgramFiles(x86)} "nodejs\node.exe")) }
  if ($env:LOCALAPPDATA) { $systemCandidates.Add((Join-Path $env:LOCALAPPDATA "Programs\nodejs\node.exe")) }

  $seen = @{}
  foreach ($candidate in $systemCandidates) {
    if (-not $candidate) { continue }
    $key = $candidate.ToLowerInvariant()
    if ($seen.ContainsKey($key)) { continue }
    $seen[$key] = $true
    $info = Get-NodeInfo -NodeExe $candidate -SourceLabel "系统 Node.js"
    if ($info) { return $info }
  }
  return $null
}

function Find-NpmCmd {
  param([string]$NodeExe)
  $nodeDir = Split-Path -Parent $NodeExe
  $localNpm = Join-Path $nodeDir "npm.cmd"
  if (Test-Path -LiteralPath $localNpm) { return $localNpm }
  $cmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { return $cmd.Source }
  $cmd2 = Get-Command npm -ErrorAction SilentlyContinue
  if ($cmd2 -and $cmd2.Source) { return $cmd2.Source }
  return $null
}

function Get-ServerState {
  $result = @{
    State = "Stopped"
    Pid   = $null
    Root  = ""
  }
  try {
    $resp = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -Uri $HealthUrl -ErrorAction Stop
    if ($resp -and $resp.Content) {
      $json = $resp.Content | ConvertFrom-Json
      if ($json -and $json.ok -eq $true) {
        $expectedKey = Normalize-PathKey $SourceRoot
        $actualKey = Normalize-PathKey ([string]$json.root)
        $result.Pid = $json.pid
        $result.Root = [string]$json.root
        if ($actualKey -and $actualKey -eq $expectedKey) {
          $result.State = "RunningHere"
        } else {
          $result.State = "RunningOther"
        }
        return $result
      }
    }
  } catch {}

  try {
    $listening = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if ($listening) {
      $result.State = "RunningOther"
    }
  } catch {
    $netstatHits = netstat -ano | Select-String ":$Port\s+.*LISTENING"
    if ($netstatHits) {
      $result.State = "RunningOther"
    }
  }
  return $result
}

function Get-AutoStartStatus {
  if (Test-Path -LiteralPath $StartupVbs) {
    try {
      $content = Get-Content -LiteralPath $StartupVbs -Raw -ErrorAction SilentlyContinue
      if ($content -and $content.IndexOf($PSCommandPath, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
        return "Enabled"
      }
      return "Other"
    } catch {
      return "Enabled"
    }
  }
  return "Disabled"
}

function Remove-LegacyScheduledTasks {
  foreach ($taskName in $LegacyTaskNames) {
    try {
      $existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
      if ($existing) {
        Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue | Out-Null
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue | Out-Null
      }
    } catch {}
  }
}

function Install-AutoStart {
  Remove-LegacyScheduledTasks
  New-Item -ItemType Directory -Force -Path $StartupDir | Out-Null
  $escapedPsPath = $PSCommandPath.Replace('"', '""')
  $vbsContent = @(
    'Option Explicit',
    'Dim shell, cmd',
    'Set shell = CreateObject("WScript.Shell")',
    "cmd = ""powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """"$escapedPsPath"""" -SilentStart""",
    'shell.Run cmd, 0, False'
  ) -join "`r`n"
  # Write UTF-16 LE with BOM so Windows Script Host handles Chinese/Unicode paths cleanly.
  [System.IO.File]::WriteAllText($StartupVbs, $vbsContent, [System.Text.Encoding]::Unicode)
  Write-LauncherLog "Installed startup autostart script: $StartupVbs"
}

function Uninstall-AutoStart {
  Remove-LegacyScheduledTasks
  if (Test-Path -LiteralPath $StartupVbs) {
    Remove-Item -LiteralPath $StartupVbs -Force -ErrorAction SilentlyContinue
  }
  Write-LauncherLog "Removed startup autostart script."
}

function Stop-ExistingServer {
  if (Test-Path -LiteralPath $PidFile) {
    try {
      $savedPidText = (Get-Content -LiteralPath $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
      if ($savedPidText -match '^\d+$') {
        $proc = Get-Process -Id ([int]$savedPidText) -ErrorAction SilentlyContinue
        if ($proc -and $proc.ProcessName -match '^node') {
          Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
        }
      }
    } catch {}
    Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
  }

  try {
    $connections = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    foreach ($conn in $connections) {
      if ($conn.OwningProcess -and $conn.OwningProcess -gt 0) {
        Stop-Process -Id $conn.OwningProcess -Force -ErrorAction SilentlyContinue
      }
    }
  } catch {
    $lines = netstat -ano | Select-String ":$Port\s+.*LISTENING"
    foreach ($line in $lines) {
      $parts = ($line.ToString() -split '\s+') | Where-Object { $_ }
      $pidText = $parts[-1]
      if ($pidText -match '^\d+$') {
        Stop-Process -Id ([int]$pidText) -Force -ErrorAction SilentlyContinue
      }
    }
  }

  for ($i = 0; $i -lt 15; $i++) {
    $state = Get-ServerState
    if ($state.State -eq "Stopped") { break }
    Start-Sleep -Milliseconds 250
  }
}

function Ensure-BuildReady {
  param($NodeInfo)
  $serverEntry = Join-Path $SourceRoot "dist\server\index.js"
  $standaloneEntry = Join-Path $SourceRoot "standalone-server.mjs"
  if ((Test-Path -LiteralPath $serverEntry) -and (Test-Path -LiteralPath $standaloneEntry)) {
    if (-not $SilentStart) {
      Write-Host "[2/4] 预构建产物已就绪，跳过编译" -ForegroundColor Green
    }
    return $true
  }

  if (-not $SilentStart) {
    Write-Host "[2/4] 未检测到预构建产物（源码模式），正在自动安装依赖并构建..." -ForegroundColor Yellow
  }
  $npmCmd = Find-NpmCmd -NodeExe $NodeInfo.Path
  if (-not $npmCmd) {
    if (-not $SilentStart) {
      Write-Host "[错误] 未找到 npm，无法从源码构建。请安装 Node.js 22+ 或使用完整整合包。" -ForegroundColor Red
    }
    return $false
  }

  $nodeDir = Split-Path -Parent $NodeInfo.Path
  $env:Path = "$nodeDir;$env:Path"

  $nodeModulesDir = Join-Path $SourceRoot "node_modules"
  if (-not (Test-Path -LiteralPath $nodeModulesDir)) {
    if (-not $SilentStart) {
      Write-Host "      正在执行 npm install（首次约需 1-2 分钟）..." -ForegroundColor DarkGray
    }
    & $npmCmd install
    if ($LASTEXITCODE -ne 0) { return $false }
  }

  if (-not $SilentStart) {
    Write-Host "      正在构建应用..." -ForegroundColor DarkGray
  }
  & $NodeInfo.Path (Join-Path $SourceRoot "scripts\vinext-runner.mjs") build
  if ($LASTEXITCODE -ne 0) { return $false }

  if (-not $SilentStart) {
    Write-Host "[2/4] 源码构建完成" -ForegroundColor Green
  }
  return $true
}

function Start-AndRegister {
  param($NodeInfo, [bool]$OpenBrowser = $true, [bool]$RegisterAutoStart = $true)

  if (-not $SilentStart) {
    Write-Host "[1/4] 运行环境：$($NodeInfo.Version)（$($NodeInfo.Source)）" -ForegroundColor Cyan
  }

  if (-not (Ensure-BuildReady -NodeInfo $NodeInfo)) {
    return $false
  }

  if ($RegisterAutoStart) {
    if (-not $SilentStart) {
      Write-Host "[3/4] 正在配置后台常驻与开机自启（无需管理员权限）..." -ForegroundColor Cyan
    }
    Install-AutoStart
  } else {
    if (-not $SilentStart) {
      Write-Host "[3/4] 跳过开机自启配置..." -ForegroundColor Cyan
    }
  }

  Stop-ExistingServer
  New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null
  New-Item -ItemType Directory -Force -Path $LogsDir | Out-Null

  $nodeDir = Split-Path -Parent $NodeInfo.Path
  $env:Path = "$nodeDir;$env:Path"
  $env:HOST = "loopback"
  $env:PORT = "$Port"

  Write-LauncherLog "Starting standalone-server.mjs with $($NodeInfo.Path)"
  $proc = Start-Process `
    -FilePath $NodeInfo.Path `
    -ArgumentList @("standalone-server.mjs") `
    -WorkingDirectory $SourceRoot `
    -RedirectStandardOutput $ServerLog `
    -RedirectStandardError $ServerErrLog `
    -WindowStyle Hidden `
    -PassThru

  Set-Content -LiteralPath $PidFile -Value $proc.Id -Encoding UTF8

  if (-not $SilentStart) {
    Write-Host "[4/4] 正在等待本地服务就绪（$AppUrl）..." -ForegroundColor Cyan
  }

  for ($i = 0; $i -lt 60; $i++) {
    $st = Get-ServerState
    if ($st.State -eq "RunningHere") {
      Write-LauncherLog "Server ready at $AppUrl (PID: $($st.Pid))"
      if (-not $SilentStart) {
        Write-Host ""
        Write-Host "[✓] 后台服务已启动！  地址：$AppUrl  （PID: $($st.Pid)）" -ForegroundColor Green
        if ($RegisterAutoStart) {
          Write-Host "[✓] 已开启开机自启！  以后无需再点启动器，直接打开浏览器访问 $AppUrl 即可。" -ForegroundColor Green
        }
        Write-Host "[i] 如需重启、停止服务或取消开机自启，再次双击「启动-Windows.bat」即可。" -ForegroundColor DarkGray
      }
      if ($OpenBrowser -and -not $NoBrowser -and -not $SilentStart) {
        Start-Process $AppUrl | Out-Null
      }
      return $true
    }
    Start-Sleep -Milliseconds 500
  }

  Write-LauncherLog "Server startup timed out."
  if (-not $SilentStart) {
    Write-Host ""
    Write-Host "[✗] 后台服务启动超时。" -ForegroundColor Red
    if (Test-Path -LiteralPath $ServerErrLog) {
      Write-Host "--- 最近错误日志 ($ServerErrLog) ---" -ForegroundColor DarkGray
      Get-Content -LiteralPath $ServerErrLog -Tail 20 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host $_ }
    }
  }
  return $false
}

function Show-InteractiveMenu {
  param($NodeInfo)
  while ($true) {
    $st = Get-ServerState
    $as = Get-AutoStartStatus

    Show-Banner
    if ($st.State -eq "RunningHere") {
      Write-Host "  服务状态：运行中 (PID: $($st.Pid))" -ForegroundColor Green
    } else {
      Write-Host "  服务状态：未运行" -ForegroundColor Yellow
    }
    Write-Host "  访问地址：$AppUrl" -ForegroundColor White
    switch ($as) {
      "Enabled"  { Write-Host "  开机自启：已开启（开机后浏览器可直开）" -ForegroundColor Green }
      "Other"    { Write-Host "  开机自启：指向其他目录（建议选 2 刷新）" -ForegroundColor Yellow }
      default    { Write-Host "  开机自启：未开启" -ForegroundColor Yellow }
    }
    Write-Host "  运行环境：$($NodeInfo.Version)（$($NodeInfo.Source)）"
    Write-Host "  源文件夹：$SourceRoot" -ForegroundColor DarkGray
    Write-Host ""
    Write-Host "  [1] 直接打开浏览器 ($AppUrl)  ← 直接回车默认选此项" -ForegroundColor White
    Write-Host "  [2] 重启后台服务并刷新开机自启"
    Write-Host "  [3] 停止后台服务（保留开机自启）"
    Write-Host "  [4] 停止后台服务并取消开机自启"
    Write-Host "  [5] 打开日志目录"
    Write-Host "  [0] 退出"
    Write-Host ""

    $choice = Read-Host "请输入选项 [1]"
    if ([string]::IsNullOrWhiteSpace($choice)) { $choice = "1" }
    $choice = $choice.Trim()
    Write-Host ""

    switch ($choice) {
      "1" {
        if ($st.State -ne "RunningHere") {
          $null = Start-AndRegister -NodeInfo $NodeInfo -OpenBrowser $true -RegisterAutoStart $true
        } else {
          Start-Process $AppUrl | Out-Null
          Write-Host "[✓] 已在浏览器中打开 $AppUrl" -ForegroundColor Green
        }
        Start-Sleep -Seconds 1
        return
      }
      "2" {
        $null = Start-AndRegister -NodeInfo $NodeInfo -OpenBrowser $true -RegisterAutoStart $true
        Write-Host ""
        Read-Host "按回车键返回菜单" | Out-Null
      }
      "3" {
        Stop-ExistingServer
        Write-Host "[✓] 已停止后台服务（下次开机仍会自动启动）。" -ForegroundColor Green
        Write-Host ""
        Read-Host "按回车键返回菜单" | Out-Null
      }
      "4" {
        Stop-ExistingServer
        Uninstall-AutoStart
        Write-Host "[✓] 已停止后台服务并取消开机自启。" -ForegroundColor Green
        Write-Host ""
        Read-Host "按回车键返回菜单" | Out-Null
      }
      "5" {
        New-Item -ItemType Directory -Force -Path $LogsDir | Out-Null
        Start-Process -FilePath $LogsDir | Out-Null
        Write-Host "[✓] 已打开日志目录：$LogsDir" -ForegroundColor Green
        Start-Sleep -Seconds 1
      }
      "0" { return }
      "q" { return }
      "Q" { return }
      default {
        Write-Host "无效选项，请输入 0-5。" -ForegroundColor Yellow
        Start-Sleep -Seconds 1
      }
    }
  }
}

# ---- Main Entry ----
$nodeInfo = Find-NodeRuntime
if (-not $nodeInfo) {
  Write-LauncherLog "No compatible Node.js 22+ runtime found."
  if ($SilentStart) { exit 1 }
  Show-Banner
  Write-Host "[✗] 未检测到可用的 Node.js 22+ 运行环境。" -ForegroundColor Red
  Write-Host ""
  Write-Host "请下载完整整合包，或安装 Node.js 22 LTS 后重试："
  Write-Host "  https://nodejs.org/" -ForegroundColor White
  Write-Host ""
  $ans = Read-Host "是否立即在浏览器中打开 Node.js 下载页？[Y/n]"
  if ([string]::IsNullOrWhiteSpace($ans) -or $ans -match '^[Yy]$') {
    Start-Process "https://nodejs.org/" | Out-Null
  }
  exit 1
}

$currentState = Get-ServerState

if ($SilentStart) {
  if ($currentState.State -eq "RunningHere") {
    exit 0
  }
  $ok = Start-AndRegister -NodeInfo $nodeInfo -OpenBrowser $false -RegisterAutoStart $false
  if ($ok) { exit 0 } else { exit 1 }
}

if ($currentState.State -eq "RunningHere") {
  Show-InteractiveMenu -NodeInfo $nodeInfo
  exit 0
}

Show-Banner
$started = Start-AndRegister -NodeInfo $nodeInfo -OpenBrowser (-not $NoBrowser) -RegisterAutoStart $true
if ($started) {
  Write-Host ""
  Write-Host "此窗口将在 3 秒后自动关闭，后台服务会持续运行..." -ForegroundColor DarkGray
  Start-Sleep -Seconds 3
  exit 0
} else {
  Write-Host ""
  Read-Host "按回车键退出" | Out-Null
  exit 1
}
