package com.turing_test.mimic_roulette.protocol.ws.server;

import com.turing_test.mimic_roulette.protocol.enums.GameState;

public record StateChangedPayload(GameState state, Long deadline, Integer currentTurnSeat) {
}
