# 拟态酒馆：恶魔特饮 — 前端交付说明

## 一、快速启动

```bash
# 1. 安装依赖（Node ≥ 20，推荐 pnpm）
pnpm install

# 2. 开发模式（默认 Mock 模式，无需后端即可完整演示）
pnpm dev
# → 浏览器打开 http://localhost:5173
# → 手机同 WiFi 访问 http://<电脑局域网IP>:5173

# 3. 生产构建
pnpm build        # 产物在 dist/
pnpm preview      # 本地预览产物
```

## 二、演示流程（Mock 模式，无后端）

1. **大屏**：打开网页 → 点「🖥️ 大屏/房主」→ 选 AI 数量（默认 2 = 2真人+2AI 开启酒保对账）→ 开一间酒馆 → 记下房间号 → 「🎲 开桌」
2. **玩家**：手机（或另开标签页）→ 点「📱 玩家入座」→ 输入房间号 → 摇签取化名（同房唯一）→ 入座
3. 对局开始：25s 回合制，道具（窥视/调包/加倍/手铐）、敬酒/自饮、**预设短句聊天**（可点名）、拍桌指认
4. **酒保对账**：每喝掉 2 杯全场暗票（信/疑，10 秒）→ 酒保公布"某两席中有几个 AI"，整局最多 2 次，记录可回看
5. 大屏视角：酒杯红绿透视、AI 红标、AI 内心 OS、对账全场视角；玩家端全部匿名，防作弊
6. 结算：胜负 + 全员阵营揭面 + AI 撒谎高光（公开嘴炮 vs 内心 OS 反差）

多标签页/多设备之间通过 BroadcastChannel + localStorage 租约自动同步（大屏为权威主机）。

## 三、切换到真实后端（B 的 Spring Boot）

1. 后端按《接口协议.md》v1.0 启动后，改一行：

```ts
// src/store.ts 顶部
const USE_MOCK = false
```

2. WebSocket 地址如非 `ws://localhost:8080/ws`，改 `store.ts` 中 `new RawWSTransport(...)` 的 URL。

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
│   ├── audio.ts            # Howler BGM + wav 音效（失败自动回退 WebAudio 合成）
│   ├── assets.ts           # 素材清单（座位→角色映射）
│   ├── pages/              # Join/Lobby/Table/Screen/Result 五个页面（hash 路由 + /join/8848 路径归一）
│   └── components/         # SeatCard/DrinkRoulette/ChatPanel(短句)/AuditPanel(对账)/TurnTimer/FxLayer/Bartender
├── scripts/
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
