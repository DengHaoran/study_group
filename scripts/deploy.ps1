$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot

if (-not (Test-Path -LiteralPath (Join-Path $projectRoot "node_modules"))) {
    throw "项目还没有完成首次配置。请先运行 .\scripts\setup.ps1"
}

Write-Host "学习小组：部署到 Cloudflare" -ForegroundColor Yellow
Write-Host "这会在你的 Cloudflare 账号中创建或更新名为 study-group 的服务。"
$answer = Read-Host "确定继续吗？输入 y 继续"
if ($answer -ne "y") {
    Write-Host "已取消，没有修改线上服务。"
    exit 0
}

& .\node_modules\.bin\wrangler.cmd whoami *> $null
if ($LASTEXITCODE -ne 0) {
    Write-Host "浏览器将打开 Cloudflare 登录授权页面，请按页面提示完成授权。" -ForegroundColor Cyan
    & .\node_modules\.bin\wrangler.cmd login
    if ($LASTEXITCODE -ne 0) { throw "Cloudflare 登录没有完成，请重新运行本脚本。" }
}

Write-Host "正在生成线上版本……"
& npm run build
if ($LASTEXITCODE -ne 0) { throw "线上版本生成失败，尚未部署。" }

Write-Host "正在上传到 Cloudflare……"
& .\node_modules\.bin\wrangler.cmd deploy --config wrangler.jsonc
if ($LASTEXITCODE -ne 0) { throw "上传失败。旧的线上版本不会被这次失败覆盖。" }

Write-Host "部署完成。请复制上方以 workers.dev 结尾的网址发给朋友。" -ForegroundColor Green
