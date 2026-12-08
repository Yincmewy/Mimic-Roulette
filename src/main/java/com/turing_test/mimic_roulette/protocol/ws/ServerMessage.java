package com.turing_test.mimic_roulette.protocol.ws;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.turing_test.mimic_roulette.common.ErrorCode;
import com.turing_test.mimic_roulette.protocol.ws.server.ErrorPayload;

import java.util.Map;

/**
 * 服务端 -> 客户端信封
 *
 * @param seq     房间级递增序号，仅广播类事件携带
 * @param replyTo 仅 ack / error 携带，等于触发它的 reqId
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ServerMessage<T>(String event, Long seq, long serverTime, String replyTo, T payload) {

    /** 房间广播，占用 seq */
    public static <T> ServerMessage<T> broadcast(String event, long seq, T payload) {
        return new ServerMessage<>(event, seq, System.currentTimeMillis(), null, payload);
    }

    /** 私发 / 可丢事件，不占 seq */
    public static <T> ServerMessage<T> direct(String event, T payload) {
        return new ServerMessage<>(event, null, System.currentTimeMillis(), null, payload);
    }

    public static ServerMessage<Map<String, Object>> ack(String reqId) {
        return new ServerMessage<>(ServerEvent.ACK, null, System.currentTimeMillis(), reqId, Map.of());
    }

    public static ServerMessage<ErrorPayload> error(String reqId, ErrorCode code, String message) {
        return new ServerMessage<>(ServerEvent.ERROR, null, System.currentTimeMillis(), reqId,
                new ErrorPayload(code.name(), message));
    }
}
