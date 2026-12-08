package com.turing_test.mimic_roulette.ws.router;

import com.turing_test.mimic_roulette.common.BizException;
import com.turing_test.mimic_roulette.common.ErrorCode;
import com.turing_test.mimic_roulette.model.ClientIdentity;
import com.turing_test.mimic_roulette.model.ClientRole;
import com.turing_test.mimic_roulette.protocol.ws.ClientEvent;
import com.turing_test.mimic_roulette.protocol.ws.ClientMessage;
import com.turing_test.mimic_roulette.protocol.ws.client.AccuseAiPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.ChatMessagePayload;
import com.turing_test.mimic_roulette.protocol.ws.client.EmptyPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.HostConfigPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.HostStartPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.PlayerActionPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.TypingPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.UseItemPayload;
import com.turing_test.mimic_roulette.service.GameService;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validator;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.util.HashMap;
import java.util.Map;
import java.util.Set;

/**
 * WS 事件路由表：event -> (角色约束, payload 类型, 处理函数)
 * <p>
 * 真人与 AI Agent 的动作都经过这里，保证校验一致。
 */
@Component
public class EventRouter {

    private final JsonMapper jsonMapper;
    private final Validator validator;
    private final Map<String, Route<?>> routes = new HashMap<>();

    public EventRouter(JsonMapper jsonMapper, Validator validator, GameService gameService) {
        this.jsonMapper = jsonMapper;
        this.validator = validator;

        // ---- 房主（大屏） ----
        route(ClientEvent.HOST_CONFIG, ClientRole.SCREEN, HostConfigPayload.class, gameService::hostConfig);
        route(ClientEvent.HOST_START, ClientRole.SCREEN, HostStartPayload.class, gameService::hostStart);

        // ---- 玩家 ----
        route(ClientEvent.USE_ITEM, ClientRole.PLAYER, UseItemPayload.class, gameService::useItem);
        route(ClientEvent.PLAYER_ACTION, ClientRole.PLAYER, PlayerActionPayload.class, gameService::playerAction);
        route(ClientEvent.CHAT_MESSAGE, ClientRole.PLAYER, ChatMessagePayload.class, gameService::chat);
        route(ClientEvent.TYPING, ClientRole.PLAYER, TypingPayload.class, gameService::typing);
        route(ClientEvent.ACCUSE_AI, ClientRole.PLAYER, AccuseAiPayload.class, gameService::accuseAi);

        // ---- 通用 ----
        route(ClientEvent.SYNC_REQUEST, null, EmptyPayload.class, (who, payload) -> gameService.sync(who));
    }

    public void dispatch(ClientIdentity who, ClientMessage message) {
        Route<?> route = routes.get(message.event());
        if (route == null) {
            throw new BizException(ErrorCode.BAD_REQUEST, "未知事件: " + message.event());
        }
        invoke(route, who, message.payload());
    }

    /**
     * @param role 允许的角色，null 表示不限
     */
    private <T> void route(String event, ClientRole role, Class<T> type, EventHandler<T> handler) {
        routes.put(event, new Route<>(role, type, handler));
    }

    private <T> void invoke(Route<T> route, ClientIdentity who, JsonNode node) {
        if (route.role() != null && route.role() != who.role()) {
            throw new BizException(ErrorCode.FORBIDDEN);
        }
        T payload = parse(node, route.type());
        Set<ConstraintViolation<T>> violations = validator.validate(payload);
        if (!violations.isEmpty()) {
            ConstraintViolation<T> first = violations.iterator().next();
            throw new BizException(ErrorCode.BAD_REQUEST, first.getPropertyPath() + " " + first.getMessage());
        }
        route.handler().handle(who, payload);
    }

    private <T> T parse(JsonNode node, Class<T> type) {
        JsonNode source = node == null || node.isNull() ? jsonMapper.createObjectNode() : node;
        try {
            return jsonMapper.treeToValue(source, type);
        } catch (JacksonException e) {
            throw new BizException(ErrorCode.BAD_REQUEST, "payload 格式错误");
        }
    }

    private record Route<T>(ClientRole role, Class<T> type, EventHandler<T> handler) {
    }
}
