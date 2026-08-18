$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot

if (-not (Test-Path -LiteralPath (Join-Path $projectRoot "node_modules"))) {
    throw "项目还没有完成首次配置。请先运行 .\scripts\setup.ps1"
}

Write-Host "正在检查筹码规则、代码类型和线上构建……" -ForegroundColor Yellow
& npm run check
if ($LASTEXITCODE -ne 0) { throw "检查没有通过。请保留上方错误信息并查看说明书的故障排查章节。" }
Write-Host "全部检查通过，可以部署。" -ForegroundColor Green
