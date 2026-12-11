# Nginx 单域名部署

以下命令在同一个 Bash 终端执行。示例仓库位于 `/srv/Mimic-Roulette`。服务器需有 JDK 17、Python 3.11+ 和 venv、Node.js 22.12+、pnpm、Nginx、curl、jq 和 flock。将域名解析到服务器，开放 80 / 443，为该域名准备好证书。

## 构建与启动

```bash
cd /srv/Mimic-Roulette
export DOMAIN=tavern.example.com  # 换成实际域名
export ORIGIN="https://$DOMAIN"
export MIMIC_JOINBASEURL="$ORIGIN/join"

python3 -m venv ai_brain/.venv
ai_brain/.venv/bin/python -m pip install -r ai_brain/requirements.txt
./gradlew bootJar
(cd frontend && pnpm install --frozen-lockfile && VITE_USE_MOCK=false VITE_WS_PORT=443 VITE_AI_BRAIN_URL= npm run build)
bash deploy/start_prod.sh
```

启动脚本默认启用 Python 桥接，路演时用 `AI_BRAIN_DEMO_MODE=true bash deploy/start_prod.sh` 启动。PID 和日志位于 `deploy/.pids/`。停服执行 `bash deploy/stop_prod.sh`。

## 加入地址与 WebSocket

- Java `RoomController.createRoom` 用 `mimic.join-base-url` 加 `/{roomId}` 生成 REST 响应的 `joinUrl`。`application.yaml` 默认值写死为 `http://localhost:5173/join`。上面的 `MIMIC_JOINBASEURL` 在启动 Java 时覆盖该值，末尾保留 `/join`。
- React 大厅 `frontend/src/pages/LobbyPage.tsx` 用 `location.origin + '/join/' + roomId` 生成可扫描的二维码和可复制的入座链接。手机扫码或打开链接后，`App.tsx` 会预填房号。Java 自带的 `static/screen.html` 另有真实二维码，读取其 `joinBase` 输入框（可保存于浏览器，默认 `location.origin`），编码 `/play.html?room=...`。本模板的站点首页提供 React 大厅。
- `frontend/src/store.ts` 开发时默认连接页面主机的 8080 端口。生产构建省略 `VITE_WS_PORT` 即使用页面端口，HTTP 连接 WS、HTTPS 连接 WSS，路径均为 `/ws`。也可显式指定 80 或 443。若先用纯 HTTP 部署，请将 `ORIGIN` 和 `MIMIC_JOINBASEURL` 改为 `http`，并省略构建命令中的 `VITE_WS_PORT=443`。音频走同域 `/tts/` 与 `/static/audio/`。

## 启用 Nginx

模板放入 `http` 上下文的 `conf.d/`。确保 Nginx 用户能读取 `frontend/dist`，证书和私钥分别位于 `/etc/letsencrypt/live/$DOMAIN/fullchain.pem`、`privkey.pem`。其他位置请调整模板。以下命令启用 HTTPS/WSS 并将 HTTP 重定向至 HTTPS。

```bash
sed -e "s/tavern\\.example\\.com/$DOMAIN/g" -e '/^    listen 80;$/d' -e 's/^# HTTPS //' \
    deploy/nginx.conf.example | sudo tee /etc/nginx/conf.d/mimic-roulette.conf >/dev/null
sudo nginx -t && sudo systemctl reload nginx
```

仅启用 HTTP 时，保留 `sed` 的域名替换，去掉后两项 `-e`。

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
