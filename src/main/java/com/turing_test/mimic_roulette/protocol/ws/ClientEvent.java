package com.turing_test.mimic_roulette.protocol.ws;

/**
 * 客户端 -> 服务端事件名，见《接口协议》第 5 节
 */
public final class ClientEvent {

    public static final String HOST_CONFIG = "host_config";
    public static final String HOST_START = "host_start";
    public static final String USE_ITEM = "use_item";
    public static final String PLAYER_ACTION = "player_action";
    public static final String CHAT_MESSAGE = "chat_message";
    public static final String TYPING = "typing";
    public static final String ACCUSE_AI = "accuse_ai";
    public static final String AUDIT_VOTE = "audit_vote";
    public static final String SYNC_REQUEST = "sync_request";
    public static final String PING = "ping";

    private ClientEvent() {
    }
}
