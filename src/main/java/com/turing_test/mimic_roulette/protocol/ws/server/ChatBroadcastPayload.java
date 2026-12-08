package com.turing_test.mimic_roulette.protocol.ws.server;

public record ChatBroadcastPayload(int seatId, String content, long ts) {
}
