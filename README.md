# 拟态酒馆 · Mimic Roulette

四位酒客，六杯酒，桌上藏着会撒谎的 AI。真人用手机做选择，观众在大屏同时看到杯底、阵营和 AI 的真实打算。

## 一局看懂

- **喝还是敬？** 每轮四杯安全、两杯有毒。安全自饮能抢到连动和道具，敬酒则把风险递给对手。窥视、调包、加倍和手铐会改变下一步的判断。
- **谁在演？** 四座可配两名或三名真人。真人和拟态客共用预设短句。双 AI 局还有酒保对账，每次点出两席，其中恰有一位 AI。你能用自己的身份和两次线索推断谁是队友。
- **什么时候拍桌？** 抓对就揭穿并淘汰 AI，认错自己掉两点血。结局揭面时，复盘把实际公屏发言、内心独白和杯底放在一起，优先展示最有反差的三次行动。

## 两块屏幕，一张桌子

```mermaid
flowchart LR
  P["手机玩家<br/>自己的道具和情报"] <-->|"REST 入座 · 玩家 WS"| J["Java 17 · Spring Boot<br/>房间锁 / 截止时间 / 动作校验 / 结算"]
  S["投屏观众<br/>杯序、阵营、内心戏"] <-->|"建房 · 大屏 WS"| J
  J -->|"单步决策 / 仇恨事件 / 重置"| A["FastAPI 智能体<br/>异步模型 + 规则决策"]
  A -->|"动作意图"| J
  J -->|"桥接失败"| B["Java 候选决策 + 本地规则"]
  S -->|"按需读取预置播报"| V["前端静态资源 /sounds"]
```

Java 为每个连接单独组装快照。玩家只拿到自己的 `you`，大屏独享 `godView` 和 `ai_thought`。窥视后，Java 先结算、刷新可见信息，再问一次 Python。AI 和真人经同一路由校验。旁白超时可以使用本地台词，音频服务不可用时仍能推进对局。

## Windows 快速体验

准备完整 JDK 17、Python 3.11+、Node.js 22.12+ 和 pnpm。在仓库根目录打开 PowerShell，首次运行先装依赖。

```powershell
python -m venv ai_brain\.venv
.\ai_brain\.venv\Scripts\python.exe -m pip install -r ai_brain\requirements.txt
pnpm --dir frontend install --frozen-lockfile
.\run-local.ps1 -WithAiBrain -Demo -WithFrontend -Lan
```

1. 用控制台打印的局域网地址在电脑打开 `/#/join`，选择大屏建房。手机需与电脑同网，并能访问 TCP 5173 和 8080。
2. 两部手机扫大厅二维码，分别抽签入座。主持人点一次页面解锁语音，开桌后将大屏投向观众。
3. 想看反差高光，可留意 AI 窥到毒酒后的激将。DEMO 在满足条件时触发，发牌和杯序仍随机。演示结束按 Ctrl+C 回收进程。

无云端密钥也可用规则决策和仓库自带的 16 条语音跑完一局。仅启动 Java 可直接运行 `.\run-local.ps1`。云模型、旁白和实时语音的配置见[部署手册](deploy/DEPLOY.md)。

## Linux 上云与回归

使用单个 Nginx 入口托管生产前端，并将 REST / WebSocket 转到 Java、语音转到 Python。房间和 AI 记忆驻留进程内，单机部署各启动一个实例。按[公网 IP 或域名部署步骤](deploy/DEPLOY.md)构建、启停并验收。

- Java 规则与协议测试运行 `./gradlew test bootJar`。
- 在仓库根目录用已安装依赖的 Python 运行 `python -m unittest discover -s ai_brain`、`python ai_brain/cli_simulator.py --smoke`、`python ai_brain/e2e_protocol_probe.py --sim-java`。
- 在 `frontend/` 运行 `node scripts/build-test.mjs`，随后运行 `node .tmp/selftest.cjs` 和 `npm run build`。
- 准备好 bootJar、前端构建产物和可用的 `java` 命令后，在测试虚拟环境额外安装 `python -m pip install "websockets>=15"`，回到根目录运行 `python scripts/stack_probe.py`。它自建本地进程，关闭云调用，跑八桌对局、断线回座、逐帧视角校验及四类故障恢复，通常需数分钟。

[接口协议](markdown/接口协议.md) · [智能体对接](ai_brain/JAVA_INTEGRATION.md) · [部署与排障](deploy/DEPLOY.md)
