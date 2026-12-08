package com.turing_test.mimic_roulette.protocol.ws.server;

public record AccuseStartedPayload(int accuserSeat, int targetSeat, long deadline) {
}
