package com.turing_test.mimic_roulette.ws;

import com.turing_test.mimic_roulette.service.RoomManager;
import lombok.RequiredArgsConstructor;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.stereotype.Component;
import org.springframework.util.MultiValueMap;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.server.HandshakeInterceptor;
import org.springframework.web.util.UriComponentsBuilder;

import java.util.Map;

/**
 * 握手阶段解析 ?roomId=&token=，鉴权结果放入 session attributes
 */
@Component
@RequiredArgsConstructor
public class TokenHandshakeInterceptor implements HandshakeInterceptor {

    public static final String ATTR_IDENTITY = "identity";

    private final RoomManager roomManager;

    @Override
    public boolean beforeHandshake(ServerHttpRequest request, ServerHttpResponse response,
                                   WebSocketHandler wsHandler, Map<String, Object> attributes) {
        MultiValueMap<String, String> params = UriComponentsBuilder.fromUri(request.getURI()).build().getQueryParams();
        roomManager.authenticate(params.getFirst("roomId"), params.getFirst("token"))
                .ifPresent(identity -> attributes.put(ATTR_IDENTITY, identity));
        // 鉴权失败也放行握手，由 GameWebSocketHandler 以 4001 关闭，前端才能拿到明确关闭码
        return true;
    }

    @Override
    public void afterHandshake(ServerHttpRequest request, ServerHttpResponse response,
                               WebSocketHandler wsHandler, Exception exception) {
    }
}
