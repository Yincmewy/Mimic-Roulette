package com.turing_test.mimic_roulette.protocol.ws;

/**
 * 服务端 -> 客户端事件名，见《接口协议》第 6 节
 */
public final class ServerEvent {

    public static final String ACK = "ack";
    public static final String ERROR = "error";
    public static final String PONG = "pong";
    public static final String ROOM_SNAPSHOT = "room_snapshot";
    public static final String STATE_CHANGED = "state_changed";
    public static final String ROUND_STARTED = "round_started";
    public static final String TURN_STARTED = "turn_started";
    public static final String ITEM_USED = "item_used";
    public static final String PEEK_RESULT = "peek_result";
    public static final String ACTION_RESULT = "action_result";
    public static final String ACCUSE_STARTED = "accuse_started";
    public static final String ACCUSE_RESULT = "accuse_result";
    public static final String CHAT_BROADCAST = "chat_broadcast";
    public static final String TYPING_CHANGED = "typing_changed";
    public static final String AI_THOUGHT = "ai_thought";
    public static final String AUDIT_STARTED = "audit_started";
    public static final String AUDIT_RESULT = "audit_result";
    public static final String AUDIT_CAPTION = "audit_caption";
    public static final String SEAT_PRESENCE = "seat_presence";
    public static final String GAME_OVER = "game_over";

    private ServerEvent() {
    }
}
