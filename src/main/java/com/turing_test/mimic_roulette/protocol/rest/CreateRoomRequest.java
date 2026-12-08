package com.turing_test.mimic_roulette.protocol.rest;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;

public record CreateRoomRequest(@NotNull @Min(1) @Max(2) Integer aiCount) {
}
