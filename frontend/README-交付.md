# 拟态酒馆：恶魔特饮 — 前端交付说明

## 一、快速启动

```bash
# 1. 安装依赖（Node ≥ 20，推荐 pnpm）
pnpm install

# 2. 开发模式（默认 Mock 模式，无需后端即可完整演示）
pnpm dev
# → 浏览器打开 http://localhost:5173
# 多设备扫码联机请看第三节

# 3. 生产构建
pnpm build        # 产物在 dist/
pnpm preview      # 本地预览产物
```

## 二、从主菜单开始

1. **大屏**选择「创建房间」，选好人数后点「生成入座码」。联机时至少两名真人入座才可开桌。只想预览流程时，在默认的 Mock 模式中点「演示开桌」即可观看自动对局。
2. **玩家**用手机扫码，或选择「加入房间」，输入四位房间号并点「抽取化名」。可以点「换一个」重新抽签，点「确认入座」进入大厅。
3. 对局开始：25s 回合制，道具（窥视/调包/加倍/手铐）、敬酒/自饮、**预设短句聊天**（可点名）、拍桌指认
4. **酒保对账**　每喝掉 2 杯全场暗票（信/疑，10 秒）。酒保点出的两席中恰有一位 AI，复查会和首查重合一席。整局最多 2 次，记录可回看
5. 大屏可见杯底、阵营和拟态客心声。玩家在揭面前只见匿名头像，选「敬酒」或「拍桌指认」后点目标座位，选「调包」后点后面的酒杯。
6. 结算时全员揭面，复盘可对照拟态客的发言、真实想法和杯底。

主菜单支持上下键选择、回车确认，Esc 关闭弹窗或取消选目标。左、右切换按钮可以更换主菜单酒保。

## 三、联机运行

Windows 下在仓库根目录执行以下命令，电脑用终端打印的局域网地址打开大屏，手机与电脑连接同一网络。

```powershell
.\run-local.ps1 -WithFrontend -Lan
```

需要 Python 智能体时加上 `-WithAiBrain`，依赖安装见[项目说明](../README.md)。单独启动 Vite 时设置环境变量 `VITE_USE_MOCK=false` 连接 Java，开发环境默认用 8080 端口。Mock 的房间注册表只在当前页面内有效，跨设备扫码需要真实后端。

背景音乐、道具音效和预置播报按需加载。Vite 从 `public/assets/audio` 及仓库的 `ai_brain/static/audio/presets` 生成带内容哈希的 JSON 文件，浏览器在内存中播放。部署时一起发布 `dist/sounds`，更换录音后重启开发服务器或重新构建前端。预置播报无需启动 Python。

## 四、目录结构

```
mimic-tavern/
├── public/assets/          # 像素美术 + 音频（22MB，manifest 1.5.1 全量接入）
│   ├── chars/              # 4 角色立绘 × 3 表情 + 匿名头像
│   ├── drinks/ items/      # 酒杯 / 道具图标
│   ├── ui/                 # 9-slice 面板/按钮、理智心
│   ├── bg/                 # 酒馆背景、vignette、scanlines
│   ├── anim/               # webp 动画（待机/动作/毒闪/揭穿/冻结）
│   └── audio/              # BGM + 15 个音效 wav
├── src/
│   ├── types.ts            # 协议 v1.0 扩展版全部类型（含对账/短句/昵称），与后端 Java DTO 严格对齐
│   ├── api.ts              # REST 四接口（建房/查房/抽昵称/入座）+ token/会话持久化
│   ├── net.ts              # RawWSTransport（真后端：token/reqId/seq/ping/关闭码/退避重连）
│   │                       # MockTransport（协议全状态机：含 AUDIT_VOTE 酒保对账 + 跨标签租约同步）
│   ├── store.ts            # Zustand 全局状态（clockOffset 校准、视角隔离、FX 触发）
│   ├── audio.ts            # 背景音乐、串行播报和 Howler 音效
│   ├── assets.ts           # 素材清单（座位→角色映射）
│   ├── pages/              # Join/Lobby/Table/Screen/Result 五个页面（hash 路由 + /join/8848 路径归一）
│   └── components/         # SeatCard/DrinkRoulette/ChatPanel(短句)/AuditPanel(对账)/TurnTimer/FxLayer/Bartender
├── scripts/
│   ├── soundbank.ts        # 开发与构建共用的声音资源索引
│   ├── selftest.ts         # 协议自测：4 项（全自动局/玩家完整局/非法拦截/跨标签同步）
│   └── build-test.mjs      # 打包自测 → .tmp/selftest.cjs
└── dist/                   # 最新生产构建产物
```

## 五、自测（可重复）

```bash
node scripts/build-test.mjs && node .tmp/selftest.cjs
# 期望输出四项全 ✓；已通过 5 轮全检 + 10 连压测
```

## 六、已按协议 v1.0（扩展版）落地的关键点

- REST `/api/rooms` 四接口（含 `/nicknames/random` 昵称抽签 + nameProof 原样提交入座）
- WS `/ws?roomId=X&token=Y`，消息信封 {event,reqId,seq,serverTime,replyTo,payload}
- 15s 心跳 ping/pong；seq 跳号自动 sync_request；页面回前台补校准
- 关闭码 4001(清token回扫码页)/4002(提示不重连)/4003(回首页)；指数退避重连 1→8s
- 时钟偏差 `clockOffset = serverTime - Date.now()`；倒计时全部用 `deadline`（epoch ms）
- 视角隔离：玩家只有 `you`（物理上无 godView 字段），大屏才有 `godView`；他人道具只见 `itemCount`
- **预设短句聊天**：`you.chatOptions` 驱动点选器，带目标短句原样发回，大厅仅不点名，限频 1条/1.5s、死者禁言
- **酒保对账**：AUDIT_VOTE 10s 暗票（信/疑），结果浮层 + 常驻 auditHistory；auditEnabled 控制开关
- 窥视情报 cupOffset 每杯 −1、过期移除，UI 标注"调包后可能失效"
- 拍桌仅 PLAYER_TURN、冻结 4s 后恢复剩余倒计时（最少 5s）
- LOBBY 快照 lobby{humanJoined,humanSlots}，玩家 seats 只含本人
- 开局后入座拒绝（GAME_ALREADY_STARTED）；重名 NICKNAME_TAKEN；座位随机重排后以快照 you.seatId 为准
- 刷新自动重连同一座位（localStorage 会话持久化）；joinUrl 路径式 `/join/8848` 自动归一
- 全部 27 个事件 + 16 个错误码（ERROR_TEXT 中文文案，含 INTERNAL_ERROR）

## 七、已知边界（真实后端负责）

- seat_presence 上下线事件由真后端驱动（前端已就绪）
- 开局座位随机重排为服务端行为
- AI Agent 的 LLM 决策与酒保台词由后端实现（ai_brain；mock 用本地台词池模拟）
