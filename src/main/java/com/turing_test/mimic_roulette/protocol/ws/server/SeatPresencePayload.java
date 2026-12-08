package com.turing_test.mimic_roulette.protocol.ws.server;

public record SeatPresencePayload(int seatId, boolean connected) {
}
