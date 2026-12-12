# 拟态酒馆上线手册

采用单机单实例部署，Java 管理所有房间，Python 进程维护 AI 记忆。Nginx 只需对外提供 80 或 443，内网服务监听 `127.0.0.1:8080` 和 `127.0.0.1:8001`。重启前请先结束现场对局，内存中的房间不会跨进程恢复。

## 准备一次

在 Linux Bash 中操作，假定仓库位于 `/srv/Mimic-Roulette`。准备 JDK 17、Python 3.11+ 与 venv、Node.js 22.12+、pnpm、Nginx、curl、jq、flock。确认 Nginx 的 `http` 块包含 `/etc/nginx/conf.d/*.conf`，运行用户可以读取 `frontend/dist`。在仓库根目录执行以下命令，按需从服务环境注入下表的模型变量。

```bash
cd /srv/Mimic-Roulette
python3 -m venv ai_brain/.venv
ai_brain/.venv/bin/python -m pip install -r ai_brain/requirements.txt
./gradlew bootJar --no-daemon
(cd frontend && pnpm install --frozen-lockfile)
```

按入口选择下面一组命令，在同一个终端继续。两种模式都可使用本地规则和预置 WAV。路演时在启动前执行 `export AI_BRAIN_DEMO_MODE=true`。切换模式或更换 Java 配置前执行 `bash deploy/stop_prod.sh`，已运行的实例会沿用启动时的配置。

## 纯公网 IP · HTTP 80

将示例 IP 换为服务器 IP，放行 TCP 80。明文连接适合短时联调，有正式域名后可切换到 HTTPS。

```bash
cd /srv/Mimic-Roulette
export DOMAIN=203.0.113.10
export ORIGIN="http://$DOMAIN"
export MIMIC_JOINBASEURL="$ORIGIN/join" MIMIC_ALLOWEDORIGINS="$ORIGIN"
(cd frontend && VITE_USE_MOCK=false VITE_WS_PORT=80 VITE_AI_BRAIN_URL= npm run build)
AI_BRAIN_ENABLED=true bash deploy/start_prod.sh
sed "s/tavern\\.example\\.com/$DOMAIN/g" deploy/nginx.conf.example \
  | sudo tee /etc/nginx/conf.d/mimic-roulette.conf >/dev/null
sudo nginx -t && sudo systemctl reload nginx
```

## 域名 · HTTPS 443 与 WSS

替换域名并解析到服务器，开放 TCP 80、443。模板从 `/etc/letsencrypt/live/$DOMAIN/` 读取 `fullchain.pem` 和 `privkey.pem`，其他位置需先修改证书路径。以下命令还会开启 HTTP 到 HTTPS 的跳转。

```bash
cd /srv/Mimic-Roulette
export DOMAIN=tavern.example.com
export ORIGIN="https://$DOMAIN"
export MIMIC_JOINBASEURL="$ORIGIN/join" MIMIC_ALLOWEDORIGINS="$ORIGIN"
(cd frontend && VITE_USE_MOCK=false VITE_WS_PORT=443 VITE_AI_BRAIN_URL= npm run build)
AI_BRAIN_ENABLED=true bash deploy/start_prod.sh
sed -e "s/tavern\\.example\\.com/$DOMAIN/g" -e '/^    listen 80;$/d' -e 's/^# HTTPS //' \
  deploy/nginx.conf.example | sudo tee /etc/nginx/conf.d/mimic-roulette.conf >/dev/null
sudo nginx -t && sudo systemctl reload nginx
```

## 入口、心跳与停服

- 大屏用 `$ORIGIN/#/join` 开房。React 大厅按 `location.origin + '/join/' + roomId` 生成二维码与复制链接。Java 的 `RoomController.createRoom` 则按 `MIMIC_JOINBASEURL` 加房号返回 `joinUrl`。Java 自带的 `screen.html` 用输入框保存的 `joinBase` 或当前源生成 `/play.html?room=...`，公网模板入口使用 React。
- `VITE_USE_MOCK=false` 连接真实服务。生产省略 `VITE_WS_PORT` 会沿用浏览器端口，开发默认 8080。HTTPS 页面使用 `wss`，HTTP 使用 `ws`。`VITE_AI_BRAIN_URL` 用于开发时的语音接口代理。预置播报在构建时从仓库内的 `ai_brain/static/audio/presets` 读取，随 `frontend/dist/sounds` 发布。替换录音后重新构建前端。
- Nginx 的 `/ws` 双向代理超时均为 3600 秒。前端每 10 秒发心跳，Java 持续 40 秒未收到消息才回收连接。页面恢复可见时同步快照。主持人暂停操作时应让浏览器保持运行。
- 启动器按顺序检查 Python 预置清单、Java 首页，再复查 Python。日志与 PID 在 `deploy/.pids/`。停服执行 `bash deploy/stop_prod.sh`，用启动时的系统账号操作。房间开局前全员离线 30 分钟后释放，终局复盘保留 10 分钟。

## 配置与密钥

Java 用 Spring Boot 绑定进程环境变量与 `application.yaml`。代码中没有 Jasypt、`ENC(...)` 解密或自定义密钥解码。Windows 的 `run-local.ps1` 可读取仓库上一级的 `.mimic-roulette-local/providers.xml`，由当前 Windows 用户的 DPAPI 解开其中的百炼和硅基流动凭证，再补齐未设置的 Java 进程变量。昵称签名使用每次启动生成的 HMAC 密钥，与模型凭证无关。

Python 通过 python-dotenv 读取 `ai_brain/.env`，已有进程变量优先。Linux 启动脚本把启动终端导出的变量传给服务，Java 不会主动解析 Python 的文件。把真实凭证留在受限的服务环境或本地文件里。浏览器可见的 `VITE_*` 只填公开地址和开关。

### Python 智能体

| 变量 | 默认值 | 作用 |
|---|---|---|
| `LLM_API_KEY` | 空 | Python 在线决策必填，与模型名配套 |
| `LLM_MODEL` | 空 | 网关提供的准确模型 ID，缺失时走 Python 规则 |
| `LLM_BASE_URL` | `https://api.openai.com/v1` | 使用兼容网关时填写其 API 根地址 |
| `LLM_TIMEOUT` | `2.5` 秒 | 单次请求上限，SDK 重试次数为 0 |
| `DASHSCOPE_API_KEY` | 空 | 实时合成和重新生成语音包时需要，预置 WAV 可直接播放 |
| `ALIYUN_TTS_MODEL` | `cosyvoice-v2` | 百炼语音模型 |
| `ALIYUN_TTS_DEALER_VOICE` | `longxiaochun_v2` | 荷官音色 |
| `ALIYUN_TTS_PLAYER_VOICE` | `longxiaoxia_v2` | 玩家音色 |
| `AI_CORS_ORIGINS` | 空 | 逗号分隔额外来源，默认允许本机环回地址。同域 Nginx 无需另填 |

仇恨值和冷却按房号与 AI 座位记录，空闲 30 分钟过期，每分钟清扫。实时语音单次等待 3.5 秒，同内容共享合成，最多 4 个不同合成任务在途。预置音频独立于实时合成。

### Java 服务与热备

| 环境变量 | 默认值 | 对应配置与用途 |
|---|---|---|
| `AI_BRAIN_ENABLED` | Java `false`，生产脚本 `true` | `mimic.ai-brain.enabled`，开启 Python 决策 |
| `AI_BRAIN_BASE_URL` | `http://127.0.0.1:8001` | `mimic.ai-brain.base-url`，Java 访问的内网地址 |
| `AI_BRAIN_DEMO_MODE` | `false` | `mimic.ai-brain.demo-mode`，窥毒撒谎演示 |
| `AI_BRAIN_TIMEOUT_MS` | `2800` | `mimic.ai-brain.timeout-ms`，含同房前序请求排队时间，建议大于 Python 的 LLM 超时 |
| `BAILIAN_BASE_URL` / `MIMIC_MODELS_DECISION_BASEURL` | 空 | Java 百炼决策服务根地址，代码追加 `/systemone` |
| `DASHSCOPE_API_KEY` / `MIMIC_MODELS_DECISION_APIKEY` | 空 | Java 百炼热备凭证，须同时配置决策根地址 |
| `MIMIC_MODELS_DECISION_MODEL` | `decision-model` | 百炼候选决策模型。使用 `decision-model-stable` 需显式覆盖并确认账号支持 |
| `MIMIC_MODELS_NARRATOR_BASEURL` | `https://api.siliconflow.cn/v1` | Java 旁白根地址，代码追加 `/chat/completions` |
| `SILICONFLOW_API_KEY` / `MIMIC_MODELS_NARRATOR_APIKEY` | 空 | 硅基流动旁白凭证，未配时使用本地文案 |
| `MIMIC_MODELS_NARRATOR_MODEL` | `deepseek-ai/DeepSeek-V4.1-Flash` | 仓库实际模型 ID，口头简称 dsv4.1 |
| `MIMIC_JOINBASEURL` | `http://localhost:5173/join` | 建房响应中的入座前缀，末尾保留 `/join` |
| `MIMIC_ALLOWEDORIGINS` | `*` | REST 与 WS 允许来源，多个用逗号分隔 |
| `MIMIC_AUDITEVERYDRINKS` / `MIMIC_MAXAUDITS` | `2` / `2` | 双 AI 局每几杯对账、最多几次，均为正整数 |
| `SERVER_ADDRESS` / `SERVER_PORT` | Spring 默认监听所有地址 / `8080` | 生产脚本用命令行固定为 `127.0.0.1:8080` |
| `JAVA_HOME` / `CLASSPATH` | 由系统提供 | Gradle 构建要求 JDK 17。Windows 脚本临时清理旧类路径并探测完整 JDK |

Spring 也可用 `MIMIC_AIBRAIN_ENABLED`、`MIMIC_AIBRAIN_BASEURL`、`MIMIC_AIBRAIN_DEMOMODE`、`MIMIC_AIBRAIN_TIMEOUTMS` 直接绑定对应属性。同一配置选一种写法。Python 规则决策返回正常 HTTP 响应时 Java 会执行该动作。桥接请求超时、不可达或响应非法时，当前步骤由 Java 接管，下次仍请求 Python。Java 的暗票和旁白也可单独使用热备提供方。

Python 桥接和 Java 热备各复用一个 JDK HttpClient，各允许 64 个在途 HTTP 交换，达到上限时当前请求立即回退。桥接建连和整次请求受桥接预算限制，Java 原生模型连接上限 2 秒、整次请求上限 3 秒，含响应体等待。项目没有定义连接池容量环境变量。JDK 的空闲连接缓存与在途请求限制分开管理。房间调度器 4 线程，WebSocket 发送池 8 线程、队列 512 个会话任务，单连接待发送上限 512 KiB。

## 线上冒烟

从仓库根目录执行。第二项会建立一个测试房间、抽签入座，再分别以大屏和玩家身份连接公网 WebSocket。

```bash
set -o pipefail
# 1. 手机直达加入链接能加载 SPA
curl -fsS "$ORIGIN/join/1234" | grep 'id="root"' >/dev/null
# 2. Java REST 和 WSS 正常，首帧仅大屏能看到 godView
ai_brain/.venv/bin/python ai_brain/e2e_protocol_probe.py --live-java "$ORIGIN"
# 3. 清单包含全部 16 条预置语音
curl -fsS "$ORIGIN/tts/presets" | jq -e '.version == "1.0" and ([.presets[] | length] | add) == 16'
# 4. 经 Nginx 取回非空的 PCM16 崩坏语音
curl -fsS "$ORIGIN/static/audio/presets/ai_meltdown_01.wav" | ai_brain/.venv/bin/python -c 'import io, sys, wave; w = wave.open(io.BytesIO(sys.stdin.buffer.read())); assert w.getsampwidth() == 2 and w.getnframes() > 0; print(w.getnframes(), "PCM16 frames")'
```
