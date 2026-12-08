package com.turing_test.mimic_roulette.protocol.ws;

import tools.jackson.databind.JsonNode;

/**
 * 客户端 -> 服务端信封，payload 由 EventRouter 按 event 反序列化为具体类型
 */
public record ClientMessage(String event, String reqId, JsonNode payload) {
}
