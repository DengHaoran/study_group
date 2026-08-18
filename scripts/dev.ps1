$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot

if (-not (Test-Path -LiteralPath (Join-Path $projectRoot "node_modules"))) {
    throw "项目还没有完成首次配置。请先运行 .\scripts\setup.ps1"
}

$env:SERVICE_SESSION_ID = [Guid]::NewGuid().ToString("N")
Write-Host "正在启动学习小组本地版……" -ForegroundColor Yellow
Write-Host "看到 Local 地址后，在浏览器打开它。要停止时按 Ctrl+C。" -ForegroundColor DarkGray
& npm run dev
