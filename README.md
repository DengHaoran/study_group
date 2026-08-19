# 博弈论学术研讨会 · 学习小组

面向学习小组的在线博弈论策略模拟应用。支持 2～12 人单一活动房间、实时 WebSocket 牌局、按 200 筹码为单位的“借一手”记账，以及当前服务批次最近 5 次房间结算。

邀请链接会自动进入加入模式并预填小组码，受邀成员只需填写昵称。
离线后即使本地身份凭证丢失，也可以使用相同昵称找回原座位和筹码；在线昵称不能被顶替。
普通玩家掉线不会立即失去当前手牌；本手结束后自动暂离，重连后自动恢复入座。
翻牌后可在本机根据本人底牌和公开公共牌精确计算 Outs、下一张命中率与河牌前成牌概率，不读取任何隐藏牌，也不增加云端请求。
房主可配置借入上限、10～120秒思考时间和内置成牌提示开关；每手200筹码与1/2盲注保持固定。

本项目只使用无现金价值的娱乐筹码，不包含充值、提现、抽水、兑换或玩家间转账。

## 快速开始

Windows 用户请先阅读 [中文使用与部署说明书](docs/USER_GUIDE.md)，或运行：

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\setup.ps1
.\scripts\dev.ps1
```

本地地址默认是 `http://localhost:3000/`。

## 常用命令

```powershell
npm run dev        # 本地开发
npm test           # 规则引擎测试
npm run typecheck  # TypeScript 检查
npm run build      # 生成 Cloudflare 版本
npm run check      # 执行以上全部检查
```

## 主要目录

- `app/`：React 研讨界面和进入页面。
- `packages/game-engine/`：纯 TypeScript 策略规则与积分引擎。
- `worker/`：Cloudflare Worker、Durable Object、房间 API 和 WebSocket。
- `scripts/`：面向 Windows 小白的一键脚本。
- `docs/USER_GUIDE.md`：注册、试玩、部署、更新和故障排查说明。
- `PLAN.md`：产品与工程计划。

## 当前记账规则

- 房间内每位玩家的昵称和内部玩家 ID 都必须唯一。
- 每位玩家进入一桌时自动借入 200。
- 再借一手固定增加 200。
- 正在参与手牌时提出的借码，会在该手结束后到账。
- 每位玩家行动限时 20 秒；超时自动过牌或弃牌。
- 加注框默认空白，支持 1/3 池、半池、满池和全下快捷填充。
- 每手结束后保留公共牌和本人手牌到下一手开始；最终摊牌只自动公开赢家（含共同赢家）的手牌，其他参与者可主动亮牌。
- 支持不落库的 20 字实时聊天、六种快捷 Emoji，以及座位旁保留 5 秒的最新消息气泡。
- 全系统同时最多一个活动房间；房主退出时结束房间并记录最终盈亏。
- 首页只保留当前服务批次最近 5 次房间结果，重启本地服务或重新部署后清空。
- 不保存逐手操作历史。

## 技术结构

- React 19 + vinext
- Cloudflare Worker
- Cloudflare Durable Objects + SQLite storage
- WebSocket Hibernation API
- Vitest
- Zod
