package com.turing_test.mimic_roulette.service;

import com.turing_test.mimic_roulette.agent.AgentManager;
import com.turing_test.mimic_roulette.client.GameClient;
import com.turing_test.mimic_roulette.model.ClientIdentity;
import com.turing_test.mimic_roulette.model.Room;
import com.turing_test.mimic_roulette.protocol.ws.client.AccuseAiPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.ChatMessagePayload;
import com.turing_test.mimic_roulette.protocol.ws.client.HostConfigPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.HostStartPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.PlayerActionPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.TypingPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.UseItemPayload;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * 游戏状态机入口，所有 WS 事件由 EventRouter 分发到这里。
 * <p>
 * TODO 每个房间一个单线程调度器，所有命令与定时器投递进去串行执行
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class GameService {

    private final RoomManager roomManager;
    private final RoomBroadcaster broadcaster;
    private final AgentManager agentManager;

    // ===== 连接生命周期 =====

    public void onConnected(GameClient client) {
        Room room = roomManager.getRoom(client.identity().roomId());
        broadcaster.snapshotTo(room, client.identity());
        // TODO 玩家上线：标记 Seat.connected，广播 seat_presence
    }

    public void onDisconnected(GameClient client) {
        // TODO 玩家下线：标记 Seat.connected=false，广播 seat_presence；LOBBY 阶段 30s 未重连释放座位
    }

    // ===== 房主（大屏） =====

    public void hostConfig(ClientIdentity who, HostConfigPayload payload) {
        // TODO 校验 LOBBY 且 aiCount + 已入座真人 ≤ 4；更新 aiCount 后 broadcaster.snapshotToAll
    }

    public void hostStart(ClientIdentity who, HostStartPayload payload) {
        // TODO 1. 校验 LOBBY 与人数，fillWithAi 时 agentManager.spawn 补位
        //      2. 随机重排 seatId
        //      3. 进入 ROUND_INTRO：洗酒杯、发道具，广播 round_started，3s 后进入 PLAYER_TURN
    }

    // ===== 玩家 =====

    public void useItem(ClientIdentity who, UseItemPayload payload) {
        // TODO 校验 PLAYER_TURN、当前行动者、持有道具与参数；结算后广播 item_used
        //      peek 额外 broadcaster.toSeat 私发 peek_result
    }

    public void playerAction(ClientIdentity who, PlayerActionPayload payload) {
        // TODO 校验后切 ACTION_RESOLVE，结算并广播 action_result
        //      3s 后判胜负 -> 下一回合 / 下一轮 / GAME_OVER
    }

    public void chat(ClientIdentity who, ChatMessagePayload payload) {
        // TODO 限频 1 条 / 1.5s；广播 chat_broadcast 并写入最近聊天
    }

    public void typing(ClientIdentity who, TypingPayload payload) {
        // TODO 去抖后 broadcaster.broadcastVolatile(typing_changed)，3s 未刷新自动置 false
    }

    public void accuseAi(ClientIdentity who, AccuseAiPayload payload) {
        // TODO 校验后切 ACCUSE_FREEZE、暂停倒计时，广播 accuse_started
        //      4s 后结算广播 accuse_result，恢复剩余倒计时（至少 5s）
    }

    // ===== 通用 =====

    public void sync(ClientIdentity who) {
        broadcaster.snapshotTo(roomManager.getRoom(who.roomId()), who);
    }
}
