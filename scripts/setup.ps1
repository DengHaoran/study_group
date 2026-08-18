$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot

Write-Host "学习小组：首次配置" -ForegroundColor Yellow
Write-Host "正在检查电脑环境……"

$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCommand) {
    Write-Host "没有找到 Node.js。请先运行下面这条命令安装长期支持版：" -ForegroundColor Red
    Write-Host "winget install OpenJS.NodeJS.LTS" -ForegroundColor Cyan
    throw "安装完成后，请关闭 PowerShell，重新打开，再运行本脚本。"
}

$nodeText = (& node --version).TrimStart("v")
$nodeVersion = [version]$nodeText
if ($nodeVersion -lt [version]"22.13.0") {
    Write-Host "当前 Node.js 版本是 $nodeText，项目需要 22.13 或更高版本。" -ForegroundColor Red
    Write-Host "请运行：winget upgrade OpenJS.NodeJS.LTS" -ForegroundColor Cyan
    throw "升级完成后，请关闭 PowerShell，重新打开，再运行本脚本。"
}

Write-Host "Node.js $nodeText 可以使用。" -ForegroundColor Green
Write-Host "正在安装项目所需组件，第一次可能需要几分钟……"
& npm install --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw "组件安装失败，请查看上方红色错误信息。" }

Write-Host ""
Write-Host "配置完成。下一步运行：" -ForegroundColor Green
Write-Host ".\scripts\dev.ps1" -ForegroundColor Cyan
