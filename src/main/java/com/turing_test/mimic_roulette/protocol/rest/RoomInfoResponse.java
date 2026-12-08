package com.turing_test.mimic_roulette.protocol.rest;

import com.turing_test.mimic_roulette.protocol.enums.GameState;

public record RoomInfoResponse(String roomId, GameState state, int humanSlots, int humanJoined, boolean joinable) {
}
