package com.turing_test.mimic_roulette.protocol.ws.client;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;

public record HostConfigPayload(@NotNull @Min(1) @Max(2) Integer aiCount) {
}
