package com.turing_test.mimic_roulette.ws;

import com.turing_test.mimic_roulette.common.BizException;
import com.turing_test.mimic_roulette.common.ErrorCode;
import com.turing_test.mimic_roulette.model.ClientIdentity;
import com.turing_test.mimic_roulette.protocol.ws.ClientEvent;
import com.turing_test.mimic_roulette.protocol.ws.ClientMessage;
import com.turing_test.mimic_roulette.protocol.ws.ServerEvent;
import com.turing_test.mimic_roulette.protocol.ws.ServerMessage;
import com.turing_test.mimic_roulette.service.RoomManager;
import com.turing_test.mimic_roulette.ws.router.EventRouter;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.PongMessage;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

import java.util.concurrent.ExecutorService;

/**
 * /ws 入口：连接生命周期 + 消息解包，业务分发交给 EventRouter
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class GameWebSocketHandler extends TextWebSocketHandler {

    private static final String ATTR_CLIENT = "client";

    private final TaskScheduler scheduler;
    private final ExecutorService wsSender;
    private final EventRouter eventRouter;
    private final RoomManager rooms;
    private final JsonMapper jsonMapper;

    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws Exception {
        ClientIdentity identity = (ClientIdentity) session.getAttributes().get(TokenHandshakeInterceptor.ATTR_IDENTITY);
        if (identity == null) {
            session.close(CloseCodes.INVALID_TOKEN);
            return;
        }
        WsGameClient client = new WsGameClient(identity, session, jsonMapper, scheduler, wsSender);
        session.getAttributes().put(ATTR_CLIENT, client);
        client.received();
        try {
            rooms.connect(client).ifPresent(old -> old.close(CloseCodes.KICKED));
        } catch (BizException e) {
            client.close(CloseCodes.INVALID_TOKEN);
        }
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        WsGameClient client = clientOf(session);
        if (client == null) {
            return;
        }

        client.received();
        ClientMessage request;
        try {
            request = jsonMapper.readValue(message.getPayload(), ClientMessage.class);
        } catch (JacksonException e) {
            client.deliver(ServerMessage.error(null, ErrorCode.BAD_REQUEST, "JSON 解析失败"));
            return;
        }

        if (request == null || request.event() == null) {
            client.deliver(ServerMessage.error(request == null ? null : request.reqId(), ErrorCode.BAD_REQUEST, "缺少事件名"));
            return;
        }
        if (ClientEvent.PING.equals(request.event())) {
            client.deliver(ServerMessage.direct(ServerEvent.PONG, null));
            return;
        }

        try {
            eventRouter.dispatch(client, request);
        } catch (BizException e) {
            client.deliver(ServerMessage.error(request.reqId(), e.getCode(), e.getMessage()));
        } catch (Exception e) {
            log.error("处理事件失败 event={}", request.event(), e);
            client.deliver(ServerMessage.error(request.reqId(), ErrorCode.INTERNAL_ERROR, ErrorCode.INTERNAL_ERROR.getMessage()));
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        WsGameClient client = clientOf(session);
        if (client != null) {
            client.stopHeartbeat();
            rooms.disconnect(client);
        }
    }

    @Override
    protected void handlePongMessage(WebSocketSession session, PongMessage message) {
        WsGameClient client = clientOf(session);
        if (client != null) {
            client.received();
        }
    }

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) {
        log.debug("传输异常 session={}: {}", session.getId(), exception.getMessage());
    }

    private WsGameClient clientOf(WebSocketSession session) {
        return (WsGameClient) session.getAttributes().get(ATTR_CLIENT);
    }
}
