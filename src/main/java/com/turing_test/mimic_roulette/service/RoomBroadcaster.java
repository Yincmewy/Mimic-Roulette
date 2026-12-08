package com.turing_test.mimic_roulette.service;

import com.turing_test.mimic_roulette.client.ClientRegistry;
import com.turing_test.mimic_roulette.model.ClientIdentity;
import com.turing_test.mimic_roulette.model.Room;
import com.turing_test.mimic_roulette.model.Seat;
import com.turing_test.mimic_roulette.protocol.ws.ServerEvent;
import com.turing_test.mimic_roulette.protocol.ws.ServerMessage;
import com.turing_test.mimic_roulette.protocol.ws.server.RoomSnapshot;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

/**
 * 房间消息推送：负责 seq 分配与按视角投递
 */
@Component
@RequiredArgsConstructor
public class RoomBroadcaster {

    private final ClientRegistry clientRegistry;
    private final SnapshotAssembler snapshotAssembler;

    /** 公共广播：占用房间 seq，玩家与大屏都收到 */
    public void broadcast(Room room, String event, Object payload) {
        ServerMessage<Object> message = ServerMessage.broadcast(event, room.nextSeq(), payload);
        clientRegistry.clientsOf(room.getRoomId()).forEach(client -> client.deliver(message));
    }

    /** 高频可丢事件（typing_changed）：不占 seq */
    public void broadcastVolatile(Room room, String event, Object payload) {
        ServerMessage<Object> message = ServerMessage.direct(event, payload);
        clientRegistry.clientsOf(room.getRoomId()).forEach(client -> client.deliver(message));
    }

    /** 仅推给大屏（ai_thought） */
    public void toScreens(Room room, String event, Object payload) {
        ServerMessage<Object> message = ServerMessage.direct(event, payload);
        clientRegistry.clientsOf(room.getRoomId()).stream()
                .filter(client -> client.identity().isScreen())
                .forEach(client -> client.deliver(message));
    }

    /** 私发给某个座位（peek_result），不占 seq */
    public void toSeat(Room room, Seat seat, String event, Object payload) {
        clientRegistry.find(room.getRoomId(), seat.getToken())
                .ifPresent(client -> client.deliver(ServerMessage.direct(event, payload)));
    }

    /** 状态切换时向所有人推送按视角裁剪的快照，共用同一个 seq */
    public void snapshotToAll(Room room) {
        long seq = room.nextSeq();
        clientRegistry.clientsOf(room.getRoomId()).forEach(client -> client.deliver(
                ServerMessage.broadcast(ServerEvent.ROOM_SNAPSHOT, seq, snapshotFor(room, client.identity()))));
    }

    /** 连接建立 / sync_request 时单独补发快照，沿用当前 seq */
    public void snapshotTo(Room room, ClientIdentity who) {
        clientRegistry.find(room.getRoomId(), who.token()).ifPresent(client -> client.deliver(
                ServerMessage.broadcast(ServerEvent.ROOM_SNAPSHOT, room.currentSeq(), snapshotFor(room, who))));
    }

    private RoomSnapshot snapshotFor(Room room, ClientIdentity who) {
        return who.isScreen() ? snapshotAssembler.forScreen(room) : snapshotAssembler.forPlayer(room, who.token());
    }
}
