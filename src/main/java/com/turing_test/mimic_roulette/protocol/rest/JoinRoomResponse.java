package com.turing_test.mimic_roulette.protocol.rest;

public record JoinRoomResponse(String playerToken, int seatId, String nickname) {
}
