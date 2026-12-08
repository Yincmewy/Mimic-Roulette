package com.turing_test.mimic_roulette.protocol.ws.client;

import jakarta.validation.constraints.NotNull;

public record AccuseAiPayload(@NotNull Integer targetSeat) {
}
