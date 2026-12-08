package com.turing_test.mimic_roulette.protocol.ws.client;

/**
 * @param fillWithAi 真人不足时是否用 AI 补位
 */
public record HostStartPayload(boolean fillWithAi) {
}
