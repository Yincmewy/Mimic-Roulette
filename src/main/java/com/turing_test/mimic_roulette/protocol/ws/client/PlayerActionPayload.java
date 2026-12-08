package com.turing_test.mimic_roulette.protocol.ws.client;

import com.turing_test.mimic_roulette.protocol.enums.ActionType;
import jakarta.validation.constraints.NotNull;

/**
 * @param targetSeat TOAST_OTHER 必填
 */
public record PlayerActionPayload(@NotNull ActionType action, Integer targetSeat) {
}
