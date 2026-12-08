package com.turing_test.mimic_roulette.protocol.ws.server;

/**
 * AI 内心 OS，仅推送大屏
 */
public record AiThoughtPayload(int seatId, String text, long ts) {
}
