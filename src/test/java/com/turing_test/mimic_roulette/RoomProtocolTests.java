package com.turing_test.mimic_roulette;

import com.turing_test.mimic_roulette.common.BizException;
import com.turing_test.mimic_roulette.common.ErrorCode;
import com.turing_test.mimic_roulette.model.Room;
import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.enums.ChatPhrase;
import com.turing_test.mimic_roulette.protocol.enums.ItemType;
import com.turing_test.mimic_roulette.protocol.rest.JoinRoomRequest;
import com.turing_test.mimic_roulette.protocol.rest.JoinRoomResponse;
import com.turing_test.mimic_roulette.service.RoomManager;
import com.turing_test.mimic_roulette.ws.CloseCodes;
import com.turing_test.mimic_roulette.ws.GameWebSocketHandler;
import com.turing_test.mimic_roulette.ws.TokenHandshakeInterceptor;
import jakarta.validation.Validator;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ExecutorService;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

@SpringBootTest(properties = {"mimic.models.decision.api-key=", "mimic.models.narrator.api-key="})
class RoomProtocolTests {
    @Autowired RoomManager rooms;
    @Autowired GameWebSocketHandler handler;
    @Autowired JsonMapper json;
    @Autowired Validator validator;
    @MockitoBean(name = "wsSender") ExecutorService sender;
    @MockitoBean(name = "gameScheduler") ThreadPoolTaskScheduler scheduler;

    private final Instant now = Instant.parse("2026-12-08T00:00:00Z");
    private final List<Timer> timers = new ArrayList<>();
    private record Timer(Instant at, Runnable action) {}

    @BeforeEach
    void clock() {
        doAnswer(call -> {
            call.getArgument(0, Runnable.class).run();
            return null;
        }).when(sender).execute(any());
        when(scheduler.getClock()).thenReturn(Clock.fixed(now, ZoneOffset.UTC));
        when(scheduler.schedule(any(Runnable.class), any(Instant.class))).thenAnswer(call -> {
            timers.add(new Timer(call.getArgument(1), call.getArgument(0)));
            return mock(ScheduledFuture.class);
        });
    }

    private Runnable lastTimer(int seconds) {
        return timers.stream().filter(timer -> timer.at().equals(now.plusSeconds(seconds)))
                .reduce((first, second) -> second).orElseThrow().action();
    }

    private class Socket {
        final WebSocketSession session = mock(WebSocketSession.class);
        final List<JsonNode> messages = new ArrayList<>();

        Socket(Room room, String token) throws Exception {
            Map<String, Object> attrs = new HashMap<>();
            rooms.authenticate(room.getRoomId(), token).ifPresent(who -> attrs.put(TokenHandshakeInterceptor.ATTR_IDENTITY, who));
            when(session.getAttributes()).thenReturn(attrs);
            when(session.isOpen()).thenReturn(true);
            doAnswer(call -> {
                TextMessage frame = call.getArgument(0);
                messages.add(json.readTree(frame.getPayload()));
                return null;
            }).when(session).sendMessage(any());
            handler.afterConnectionEstablished(session);
        }

        JsonNode lastSnapshot() {
            return messages.stream().filter(m -> m.path("event").asString().equals("room_snapshot"))
                    .reduce((first, second) -> second).orElseThrow().path("payload");
        }

        void send(String event, Object payload) throws Exception {
            messages.clear();
            String frame = json.writeValueAsString(Map.of("event", event, "reqId", "r", "payload", payload));
            handler.handleMessage(session, new TextMessage(frame));
        }

        List<String> events() {
            return messages.stream().map(m -> m.path("event").asString()).toList();
        }

        void rejected(String code) {
            assertThat(events()).containsExactly("error");
            assertThat(messages.get(0).path("replyTo").asString()).isEqualTo("r");
            assertThat(messages.get(0).at("/payload/code").asString()).isEqualTo(code);
        }

        void disconnect() throws Exception {
            handler.afterConnectionClosed(session, CloseStatus.NORMAL);
        }
    }

    private JoinRoomResponse join(Room room) {
        return rooms.join(room.getRoomId(), rooms.suggestNickname(room.getRoomId()));
    }

    @Test
    void onlyIssuedNicknamesCanJoinTheirRoomAndNamesRemainUnique() {
        Room room = rooms.createRoom(1);
        Room other = rooms.createRoom(1);
        String id = room.getRoomId();
        JoinRoomRequest choice = rooms.suggestNickname(id);
        assertThat(room.humanJoined()).isZero();
        assertThat(validator.validate(choice)).isEmpty();
        assertThat(validator.validate(new JoinRoomRequest("自选昵称", null))).isNotEmpty();
        assertThatThrownBy(() -> rooms.join(id, new JoinRoomRequest("自选昵称", choice.nameProof())))
                .isInstanceOfSatisfying(BizException.class, e -> assertThat(e.getCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        assertThatThrownBy(() -> rooms.join(other.getRoomId(), choice))
                .isInstanceOfSatisfying(BizException.class, e -> assertThat(e.getCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        JoinRoomResponse joined = rooms.join(id, choice);
        assertThat(joined.nickname()).isEqualTo(choice.nickname());
        assertThat(room.findByToken(joined.playerToken()).orElseThrow().getNickname()).isEqualTo(choice.nickname());
        assertThatThrownBy(() -> rooms.join(id, choice)).isInstanceOfSatisfying(BizException.class,
                e -> assertThat(e.getCode()).isEqualTo(ErrorCode.NICKNAME_TAKEN));
        assertThat(rooms.suggestNickname(id).nickname()).isNotEqualTo(choice.nickname());
        assertThat(room.humanJoined()).isOne();
    }

    @Test
    void screenKeepsDistinctLobbyNicknamesThroughConfigChangesAndShuffle() throws Exception {
        Room room = rooms.createRoom(2);
        Socket screen = new Socket(room, room.getScreenKey());
        var names = screen.lastSnapshot().at("/lobby/aiNicknames");
        assertThat(names.size()).isEqualTo(2);
        String first = names.get(0).asString();
        String second = names.get(1).asString();
        assertThat(first).isNotBlank().isNotEqualTo(second);
        assertThat(second).isNotBlank();
        screen.send("host_config", Map.of("aiCount", 1));
        assertThat(screen.lastSnapshot().at("/lobby/aiNicknames").size()).isOne();
        assertThat(screen.lastSnapshot().at("/lobby/aiNicknames/0").asString()).isEqualTo(first);
        screen.send("host_config", Map.of("aiCount", 2));
        Socket player = new Socket(room, join(room).playerToken());
        join(room);
        assertThat(player.lastSnapshot().path("lobby").has("aiNicknames")).isFalse();
        assertThat(screen.lastSnapshot().at("/lobby/aiNicknames")).isEqualTo(names);
        screen.send("host_start", Map.of());
        assertThat(room.getSeats()).extracting(s -> s.getNickname()).doesNotHaveDuplicates();
        assertThat(room.getSeats()).filteredOn(s -> s.getCamp() == Camp.AI)
                .extracting(s -> s.getNickname()).containsExactlyInAnyOrder(first, second);
    }

    @Test
    void startsFromDocumentedPayloadAndKeepsLobbyNamesPrivate() throws Exception {
        Room room = rooms.createRoom(1);
        Socket screen = new Socket(room, room.getScreenKey());
        screen.send("host_start", Map.of());
        screen.rejected("INVALID_CONFIG");
        JoinRoomResponse first = join(room);
        Socket player = new Socket(room, first.playerToken());
        assertThat(player.messages.get(0).at("/payload/seats/0/connected").asBoolean()).isTrue();
        join(room);
        join(room);
        assertThat(screen.lastSnapshot().path("seats").size()).isEqualTo(3);
        player.send("sync_request", Map.of());
        assertThat(player.events()).containsExactly("ack", "room_snapshot");
        assertThat(player.lastSnapshot().path("seats").size()).isOne();
        assertThat(player.lastSnapshot().at("/seats/0/nickname").asString()).isEqualTo(first.nickname());
        assertThat(player.lastSnapshot().at("/lobby/humanJoined").asInt()).isEqualTo(3);
        assertThat(player.lastSnapshot().has("godView")).isFalse();
        screen.send("host_config", Map.of("aiCount", 2));
        screen.rejected("INVALID_CONFIG");
        player.send("player_action", Map.of("action", "DRINK_SELF"));
        player.rejected("INVALID_STATE");
        screen.send("host_start", Map.of());
        assertThat(screen.events()).startsWith("ack").contains("round_started", "room_snapshot");
        assertThat(player.lastSnapshot().path("seats").size()).isEqualTo(4);
        for (int i = 0; i < 4; i++) {
            assertThat(player.lastSnapshot().path("seats").get(i).path("seatId").asInt()).isEqualTo(i);
        }
        assertThat(screen.lastSnapshot().at("/drinks/remaining").asInt()).isEqualTo(6);
        assertThat(screen.lastSnapshot().has("godView")).isTrue();
        assertThat(player.lastSnapshot().path("state").asString()).isEqualTo("ROUND_INTRO");
        lastTimer(3).run();
        assertThat(screen.events()).contains("turn_started");
        lastTimer(25).run();
        assertThat(screen.events()).contains("action_result");
        assertThat(player.lastSnapshot().path("state").asString()).isEqualTo("ACTION_RESOLVE");
        player.disconnect();
        assertThat(rooms.authenticate(room.getRoomId(), first.playerToken())).isPresent();
    }

    @Test
    void auditBroadcastAndReconnectCarryTheSameMixedPairWithoutCampLabels() throws Exception {
        Room room = rooms.createRoom(2);
        Socket screen = new Socket(room, room.getScreenKey());
        var token = join(room).playerToken();
        Socket player = new Socket(room, token);
        join(room);
        screen.send("host_start", Map.of());
        lastTimer(3).run();
        for (int cup = 0; cup < 2; cup++) {
            lastTimer(25).run();
            lastTimer(3).run();
        }
        assertThat(player.lastSnapshot().path("state").asString()).isEqualTo("AUDIT_VOTE");
        assertThat(player.events()).doesNotContain("audit_result");
        lastTimer(10).run();
        var result = player.messages.stream().filter(m -> m.path("event").asString().equals("audit_result"))
                .findFirst().orElseThrow().path("payload");
        assertThat(result.propertyNames()).containsExactlyInAnyOrder("auditId", "round", "topic", "votes", "checkedSeats", "aiCount");
        assertThat(result.path("aiCount").asInt()).isOne();
        var pair = result.path("checkedSeats");
        assertThat(pair.size()).isEqualTo(2);
        var camps = screen.lastSnapshot().at("/godView/camps");
        assertThat(camps.path(pair.get(0).asString())).isNotEqualTo(camps.path(pair.get(1).asString()));
        player.disconnect();
        var reconnected = new Socket(room, token).lastSnapshot();
        assertThat(reconnected.at("/auditHistory/0")).isEqualTo(result);
        assertThat(reconnected.has("godView")).isFalse();
        for (var seat : reconnected.path("seats")) assertThat(seat.path("revealed").isNull()).isTrue();
    }

    @Test
    void releasesOnlyTheExpiredLobbySeatAndRejectsItsOldToken() throws Exception {
        Room room = rooms.createRoom(1);
        JoinRoomResponse first = join(room);
        Socket old = new Socket(room, first.playerToken());
        old.disconnect();
        Runnable firstExpiry = lastTimer(30);
        Socket replacement = new Socket(room, first.playerToken());
        firstExpiry.run();
        Socket latest = new Socket(room, first.playerToken());
        verify(replacement.session).close(CloseCodes.KICKED);
        replacement.disconnect();
        JoinRoomResponse second = join(room);
        new Socket(room, second.playerToken());
        assertThat(room.findByToken(first.playerToken()).orElseThrow().isConnected()).isTrue();
        latest.disconnect();
        lastTimer(30).run();
        assertThat(rooms.authenticate(room.getRoomId(), first.playerToken())).isEmpty();
        assertThat(rooms.authenticate(room.getRoomId(), second.playerToken())).isPresent();
        JoinRoomResponse next = join(room);
        assertThat(next.seatId()).isEqualTo(first.seatId()).isNotEqualTo(second.seatId());
        lastTimer(30).run();
        assertThat(rooms.authenticate(room.getRoomId(), next.playerToken())).isEmpty();
    }

    @Test
    void fillsVacanciesAndDispatchesPlayerCommandsOnce() throws Exception {
        Room room = rooms.createRoom(1);
        Socket screen = new Socket(room, room.getScreenKey());
        JoinRoomResponse first = join(room);
        Socket player = new Socket(room, first.playerToken());
        screen.send("host_start", Map.of("fillWithAi", true));
        screen.rejected("INVALID_CONFIG");
        join(room);
        screen.send("host_start", Map.of("fillWithAi", true));
        assertThat(screen.events()).startsWith("ack").contains("round_started");
        assertThat(room.getAiCount()).isEqualTo(2);
        Runnable endIntro = lastTimer(3);

        player.send("typing", Map.of("typing", true));
        assertThat(player.events()).containsExactly("ack");
        player.send("chat_message", Map.of("content", "hello"));
        player.rejected("BAD_REQUEST");
        player.send("chat_message", Map.of("phraseId", "UNKNOWN"));
        player.rejected("BAD_REQUEST");
        player.send("chat_message", Map.of("phraseId", "TRUST_YOU"));
        assertThat(player.events()).containsExactly("ack", "chat_broadcast");
        assertThat(player.messages.get(1).at("/payload/content").asString()).isEqualTo(ChatPhrase.TRUST_YOU.content);
        player.send("chat_message", Map.of("phraseId", "DARE_DRINK"));
        player.rejected("RATE_LIMITED");

        // 用固定的行动者验证道具和动作，避免随机座位使测试依赖 AI 回合。
        endIntro.run();
        var actor = room.findByToken(first.playerToken()).orElseThrow();
        room.setCurrentTurnSeat(actor.getSeatId());
        actor.getItems().add(ItemType.PEEK);
        player.send("use_item", Map.of("itemType", "peek"));
        assertThat(player.events()).containsExactly("ack", "peek_result", "item_used", "room_snapshot");
        assertThat(screen.events()).doesNotContain("peek_result");
        assertThat(player.lastSnapshot().at("/you/knowledge").size()).isOne();
        player.send("player_action", Map.of("action", "TOAST_OTHER", "targetSeat", actor.getSeatId()));
        player.rejected("INVALID_TARGET");
        player.send("player_action", Map.of("action", "DRINK_SELF"));
        assertThat(player.events()).startsWith("ack").contains("action_result");
        assertThat(player.lastSnapshot().at("/you/knowledge").size()).isZero();
    }

    @Test
    void addressedAgentAnswersThroughTheSamePublicChatProtocol() throws Exception {
        Room room = rooms.createRoom(2);
        Socket screen = new Socket(room, room.getScreenKey());
        var human = join(room);
        Socket player = new Socket(room, human.playerToken());
        join(room);
        screen.send("host_start", Map.of());
        int humanId = player.lastSnapshot().at("/you/seatId").asInt();
        int agentId = room.getSeats().stream().filter(s -> s.getCamp() == Camp.AI).findFirst().orElseThrow().getSeatId();
        JsonNode options = player.lastSnapshot().at("/you/chatOptions");
        assertThat(options.isArray()).isTrue();
        player.send("chat_message", Map.of("phraseId", "DARE_DRINK", "targetSeat", humanId));
        player.rejected("INVALID_TARGET");
        int before = timers.size();
        player.send("chat_message", Map.of("phraseId", "DARE_DRINK", "targetSeat", agentId));
        var replies = timers.subList(before, timers.size()).stream()
                .filter(timer -> timer.at().isBefore(now.plusSeconds(3))).toList();
        assertThat(replies).hasSize(1);
        replies.get(0).action().run();
        assertThat(player.events()).containsExactly("ack", "chat_broadcast", "chat_broadcast");
        JsonNode question = player.messages.get(1).path("payload");
        JsonNode reply = player.messages.get(2).path("payload");
        assertThat(reply.path("seatId").asInt()).isEqualTo(agentId);
        assertThat(reply.path("targetSeat").asInt()).isEqualTo(humanId);
        assertThat(reply.propertyNames()).containsExactlyInAnyOrderElementsOf(question.propertyNames());
        assertThat(options).anyMatch(o -> o.path("phraseId").equals(reply.path("phraseId"))
                && o.path("content").equals(reply.path("content")));
        player.disconnect();
        Socket reconnected = new Socket(room, human.playerToken());
        assertThat(reconnected.lastSnapshot().path("recentChats")).containsExactly(question, reply);
    }

    @Test
    void slowPeerHasOneQueuedWriterAndOrderedFrames() throws Exception {
        List<Runnable> writes = new ArrayList<>();
        doAnswer(call -> writes.add(call.getArgument(0, Runnable.class))).when(sender).execute(any());
        Room room = rooms.createRoom(2);
        Socket screen = new Socket(room, room.getScreenKey());
        screen.send("ping", Map.of());
        screen.send("sync_request", Map.of());
        assertThat(screen.messages).isEmpty();
        assertThat(writes).hasSize(1);
        writes.get(0).run();
        assertThat(screen.events()).containsExactly("room_snapshot", "pong", "ack", "room_snapshot");
    }

    @Test
    void idleLobbyExpiresOnlyWhileEmptyAndDissolutionInvalidatesSeatTimers() throws Exception {
        Room room = rooms.createRoom(2);
        var initialExpiry = lastTimer(1800);
        Socket screen = new Socket(room, room.getScreenKey());
        initialExpiry.run();
        assertThat(rooms.getRoom(room.getRoomId())).isSameAs(room);
        screen.disconnect();
        var expired = lastTimer(1800);
        join(room);
        expired.run();
        assertThat(rooms.getRoom(room.getRoomId())).isSameAs(room);
        var seatExpiry = lastTimer(30);
        lastTimer(1800).run();
        assertThat(rooms.authenticate(room.getRoomId(), room.getScreenKey())).isEmpty();
        seatExpiry.run();
        assertThat(room.getSeats()).hasSize(1);
    }

    @Test
    void reconnectAfterFinalRevealReceivesTheOriginalRecapAfterTheSnapshot() throws Exception {
        Room room = rooms.createRoom(2);
        Socket screen = new Socket(room, room.getScreenKey());
        var first = join(room);
        join(room);
        screen.send("host_start", Map.of());
        for (var seat : room.getSeats()) {
            if (seat.getCamp() == Camp.AI) seat.setAlive(false);
        }
        lastTimer(3).run();
        lastTimer(25).run();
        lastTimer(3).run();
        JsonNode original = screen.messages.stream().filter(m -> m.path("event").asString().equals("game_over"))
                .findFirst().orElseThrow().path("payload");
        Socket rejoined = new Socket(room, first.playerToken());
        assertThat(rejoined.events()).containsExactly("room_snapshot", "seat_presence", "game_over");
        assertThat(rejoined.lastSnapshot().has("godView")).isFalse();
        assertThat(rejoined.messages.get(2).path("payload")).isEqualTo(original);
    }

    @Test
    void heartbeatUsesInboundActivityAndIgnoresObsoleteTimers() throws Exception {
        Room room = rooms.createRoom(1);
        Socket screen = new Socket(room, room.getScreenKey());
        Runnable idleAtConnect = lastTimer(40);
        screen.send("sync_request", Map.of());
        Runnable idleAfterSync = lastTimer(40);
        screen.send("ping", Map.of());
        assertThat(screen.events()).containsExactly("pong");
        idleAtConnect.run();
        idleAfterSync.run();
        verify(screen.session, never()).close(any());
        lastTimer(40).run();
        verify(screen.session).close(CloseStatus.GOING_AWAY.withReason("read timeout"));
    }
}
