package com.turing_test.mimic_roulette.protocol.rest;

public record CreateRoomResponse(String roomId, String screenKey, String joinUrl) {
}
