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
import org.springframework.web.socket.adapter.NativeWebSocketSession;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.util.ArrayDeque;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;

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
    private final ExecutorService sender;
    private final ArrayDeque<TextMessage> outgoing = new ArrayDeque<>();
    private int queuedBytes;

    private final TaskScheduler scheduler;
    private final DeadlineTimer readTimeout = new DeadlineTimer();

    public WsGameClient(ClientIdentity identity, WebSocketSession session, JsonMapper jsonMapper,
                        TaskScheduler scheduler, ExecutorService sender) {
        this.scheduler = scheduler;
        this.identity = identity;
        this.sender = sender;
        this.session = session;
        if (session instanceof NativeWebSocketSession nativeSession) {
            var socket = nativeSession.getNativeSession(jakarta.websocket.Session.class);
            if (socket != null) {
                socket.getUserProperties().put("org.apache.tomcat.websocket.BLOCKING_SEND_TIMEOUT", (long) SEND_TIME_LIMIT_MS);
            }
        }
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
        var frame = new TextMessage(jsonMapper.writeValueAsBytes(message));
        // One writer per session. Never wait for a socket while holding the room lock.
        synchronized (outgoing) {
            if (queuedBytes + frame.getPayloadLength() <= BUFFER_SIZE_LIMIT) {
                outgoing.addLast(frame);
                queuedBytes += frame.getPayloadLength();
                if (outgoing.size() > 1) return;
                try {
                    sender.execute(this::flush);
                    return;
                } catch (RejectedExecutionException busy) {
                    log.warn("WebSocket sender saturated");
                }
            }
        }
        close(CloseStatus.SESSION_NOT_RELIABLE);
    }

    private void flush() {
        try {
            while (session.isOpen()) {
                TextMessage next;
                synchronized (outgoing) {
                    next = outgoing.getFirst();
                }
                session.sendMessage(next);
                synchronized (outgoing) {
                    queuedBytes -= outgoing.removeFirst().getPayloadLength();
                    if (outgoing.isEmpty()) return;
                }
            }
        } catch (IOException | IllegalStateException error) {
            log.warn("WebSocket write failed room={} type={}", identity.roomId(), error.getClass().getSimpleName());
            close(CloseStatus.SESSION_NOT_RELIABLE);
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
