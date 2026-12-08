package com.turing_test.mimic_roulette.protocol.rest;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record JoinRoomRequest(@NotBlank @Size(max = 8) String nickname) {
}
