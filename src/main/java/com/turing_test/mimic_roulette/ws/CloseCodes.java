package com.turing_test.mimic_roulette.ws;

import org.springframework.web.socket.CloseStatus;

/**
 * 自定义 WebSocket 关闭码，见《接口协议》3.3
 */
public final class CloseCodes {

    public static final CloseStatus INVALID_TOKEN = new CloseStatus(4001, "invalid token");
    public static final CloseStatus KICKED = new CloseStatus(4002, "logged in elsewhere");
    public static final CloseStatus ROOM_CLOSED = new CloseStatus(4003, "room closed");

    private CloseCodes() {
    }
}
