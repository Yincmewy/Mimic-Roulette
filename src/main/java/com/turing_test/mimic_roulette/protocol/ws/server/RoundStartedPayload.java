package com.turing_test.mimic_roulette.protocol.ws.server;

import java.util.Map;

/**
 * @param dealt 各座位本轮获得的道具数量（seatId -> count）
 */
public record RoundStartedPayload(int round, int total, int safe, int poison, Map<Integer, Integer> dealt) {
}
