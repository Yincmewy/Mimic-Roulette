package com.turing_test.mimic_roulette.ws;

import com.turing_test.mimic_roulette.client.GameClient;
import com.turing_test.mimic_roulette.model.ClientIdentity;
import com.turing_test.mimic_roulette.model.DeadlineTimer;
import com.turing_test.mimic_roulette.protocol.ws.ServerMessage;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import org.springframework.web.socket.handler.SessionLimitExceededException;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;

/**
 * 真人玩家 / 大屏的 WebSocket 连接
 */
@Slf4j
public class WsGameClient implements GameClient {

    private static final int SEND_TIME_LIMIT_MS = 5_000;
    private static final int BUFFER_SIZE_LIMIT = 512 * 1024;

    private final ClientIdentity identity;
    private final WebSocketSession session;
    private final JsonMapper jsonMapper;

    private final TaskScheduler scheduler;
    private final DeadlineTimer readTimeout = new DeadlineTimer();

    public WsGameClient(ClientIdentity identity, WebSocketSession session, JsonMapper jsonMapper, TaskScheduler scheduler) {
        this.scheduler = scheduler;
        this.identity = identity;
        // 多线程同时广播时保证发送串行
        this.session = new ConcurrentWebSocketSessionDecorator(session, SEND_TIME_LIMIT_MS, BUFFER_SIZE_LIMIT);
        this.jsonMapper = jsonMapper;
    }

    public synchronized void received() {
        if (session.isOpen()) {
            readTimeout.arm(scheduler, this, scheduler.getClock().instant().plusSeconds(40),
                    () -> close(CloseStatus.GOING_AWAY.withReason("read timeout")));
        }
    }

    public synchronized void stopHeartbeat() {
        readTimeout.cancel();
    }

    @Override
    public ClientIdentity identity() {
        return identity;
    }

    @Override
    public void deliver(ServerMessage<?> message) {
        if (!session.isOpen()) {
            return;
        }
        try {
            session.sendMessage(new TextMessage(jsonMapper.writeValueAsString(message)));
        } catch (IOException | IllegalStateException | SessionLimitExceededException e) {
            log.warn("发送失败 room={} event={}: {}", identity.roomId(), message.event(), e.getMessage());
        }
    }

    @Override
    public void close(CloseStatus status) {
        try {
            session.close(status);
        } catch (IOException e) {
            log.debug("关闭连接失败: {}", e.getMessage());
        }
    }
}
