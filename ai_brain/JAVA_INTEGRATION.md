# Java 17 接入拟态酒馆 AI

在项目根目录的 PowerShell 中启动。将供应商配置填入 `ai_brain/.env`。

```powershell
python -m venv ai_brain/.venv
ai_brain/.venv/Scripts/python.exe -m pip install -r ai_brain/requirements.txt
ai_brain/.venv/Scripts/python.exe -m uvicorn ai_brain.main:app --host 127.0.0.1 --port 8001
```

交互文档 [http://127.0.0.1:8001/docs](http://127.0.0.1:8001/docs)。

## GET /health

请求无正文，响应示例如下。

```json
{"status":"ok"}
```

## POST /decide

请求传入当前行动者的玩家视角快照。

```json
{"room_id":"8848","round":2,"ai_seat_id":2,"persona_id":"fake_newbie","remaining":4,"safe_left":2,"poison_left":2,"current_doubled":false,"my_items":["peek"],"my_knowledge":[],"accuse_left":1,"items_used_this_turn":0,"seats":[{"seat_id":0,"nickname":"阿零","hp":2,"alive":true,"handcuffed":false},{"seat_id":2,"nickname":"夜猫子","hp":3,"alive":true,"handcuffed":false}],"recent_chats":[],"is_demo_mode":true}
```

响应只包含一步意图。

```json
{"action_type":"use_item","item":"peek","swap_index":null,"target_seat":null,"inner_thought":"先看一眼。","chat_lines":[],"emotion":"neutral","is_fallback":true,"tts_url":null,"is_bluff":false,"drama_score":5}
```

收到 `use_item/peek` 后由 Java 权威状态机执行并消耗道具，递增 `items_used_this_turn`，将私有结果（如 `{"round":2,"cup_offset":0,"result":"poison","via":"peek"}`）加入 `my_knowledge`。仍在同一行动回合时，用更新后的完整快照再调一次。每次只执行一个合法动作，遵守回合截止时间和两次道具上限。

## POST /chat_react

```json
{"room_id":"8848","ai_seat_id":2,"persona_id":"college_bro","message":{"seat_id":0,"content":"2号你敢喝吗","ts":1765190400000},"force_reply":true}
```

```json
{"inner_thought":"他在试我。","chat_lines":["你先端稳你的杯子。"],"emotion":"amused","is_fallback":false,"tts_url":null}
```

按顺序发送 `chat_lines`，同一座位的两条聊天间隔至少 **1.6 秒**。AI 聊天反应另有每房间每座位 **6 秒**冷却，`force_reply` 触发回应也遵守冷却。空数组表示本次保持沉默。

## POST /dealer_comment

```json
{"room_id":"8848","event":"action_result","payload":{"actor_seat":0,"action":"TOAST_OTHER","drinker_seat":2,"drink_result":"poison","doubled":false,"damage":1,"hp_after":1,"eliminated":false,"extra_turn":false,"drawn_item":false,"timeout":false}}
```

```json
{"line":"酒还没凉，你倒先上头了。","is_fallback":false,"tts_url":null}
```

## POST /event_hook

向接收事件的 AI 座位递交一次结算结果。`event` 与荷官接口均支持 `action_result`、`item_used`、`accuse_result` 和 `game_over`。嵌套的座位和复盘条目也使用 snake_case。

```json
{"room_id":"8848","ai_seat_id":2,"event":"accuse_result","payload":{"accuser_seat":0,"target_seat":2,"success":true,"target_camp":"ai","accuser_hp_after":3,"target_eliminated":true,"accuser_eliminated":false}}
```

```json
{"ok":true}
```

## POST /tts/synthesize

```json
{"text":"等下，我这杯明明是果汁啊！","role":"player","voice":null,"glitch_death":true}
```

```json
{"tts_url":"/static/audio/0123456789abcdef0123456789abcdef.wav","cached":false,"glitch_applied":true}
```

`role` 取 `dealer` 或 `player`。将返回的相对 URL 拼到 AI 服务地址播放。缺少凭据、超时或合成失败时响应为 `{"tts_url":null,"cached":false,"glitch_applied":false}`。决策、聊天和荷官响应可直接复用普通语音缓存，遇到空 URL 时大屏可按需请求合成，玩家台词用一个空格连接。

Java 为玩家和大屏分别组装广播。玩家只收公开台词和游戏事件，**仅大屏消费 `inner_thought` 与 `tts_url`**。`is_bluff` 与 `drama_score` 留在服务端，供终局挑选复盘片段。

## 房间重置与浏览器联调

销毁或复用房号前调用 `POST /rooms/{room_id}/reset`（无正文，返回 `{"ok":true}`），会清除全房间的仇恨值和聊天冷却。闲置满 30 分钟的房间也会自动清理。

本机开发页面（如 `http://localhost:5173`）可跨域读取 `GET /tts/presets`，将清单条目的 `url` 拼到 AI 服务地址即可播放。浏览器也可跨域调用 `POST /tts/synthesize`。局域网大屏联调时，在 AI 服务的 `AI_CORS_ORIGINS` 填入前端的完整源（例如 `http://192.168.1.10:5173`，多项用逗号分隔），重启服务后生效。

在仓库根目录运行 `python ai_brain/e2e_protocol_probe.py --sim-java` 验证 v1.0 回合。Java 启动后运行 `python ai_brain/e2e_protocol_probe.py --live-java http://127.0.0.1:8080` 检查真实快照的视角隔离。新版主干的公屏聊天使用 `you.chatOptions` 提供的 `phraseId` 和可选的 `targetSeat`。

## Java 17 异步调用

项目使用 Jackson Databind 2.15 或更高的 2.x 版本。传入快照 DTO，返回的 future 可直接接到房间执行器。

```java
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CompletableFuture;

public final class AiBrain {
    private static final URI BASE = URI.create("http://127.0.0.1:8001");
    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static final ObjectMapper JSON = new ObjectMapper()
        .setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE);

    public record Decision(String actionType, String item, Integer swapIndex, Integer targetSeat,
                           String innerThought, List<String> chatLines, String emotion,
                           boolean isFallback, String ttsUrl, boolean isBluff, int dramaScore) {}

    public static CompletableFuture<Decision> decide(Object playerSnapshot) {
        return post("/decide", playerSnapshot, Decision.class);
    }

    public static <T> CompletableFuture<T> post(String path, Object body, Class<T> type) {
        final byte[] bytes;
        try {
            bytes = JSON.writeValueAsBytes(body);
        } catch (IOException e) {
            return CompletableFuture.failedFuture(e);
        }
        var request = HttpRequest.newBuilder(BASE.resolve(path)).timeout(Duration.ofSeconds(5))
            .header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofByteArray(bytes)).build();
        return HTTP.sendAsync(request, HttpResponse.BodyHandlers.ofByteArray()).thenApply(response -> {
            if (response.statusCode() != 200) {
                throw new IllegalStateException("AI HTTP " + response.statusCode());
            }
            try {
                return JSON.readValue(response.body(), type);
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
        });
    }
}
```
