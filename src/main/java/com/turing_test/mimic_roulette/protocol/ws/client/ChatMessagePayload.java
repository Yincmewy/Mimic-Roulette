package com.turing_test.mimic_roulette.protocol.ws.client;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record ChatMessagePayload(@NotBlank @Size(max = 40) String phraseId, Integer targetSeat) {
}
