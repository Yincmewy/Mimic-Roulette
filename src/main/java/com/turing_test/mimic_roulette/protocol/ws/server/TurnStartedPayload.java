package com.turing_test.mimic_roulette.protocol.ws.server;

import java.util.List;

/**
 * @param skipped 本次轮转中因手铐被跳过的座位
 */
public record TurnStartedPayload(int seatId, long deadline, boolean extraTurn, List<Integer> skipped) {
}
