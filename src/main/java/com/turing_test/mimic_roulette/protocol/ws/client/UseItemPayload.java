package com.turing_test.mimic_roulette.protocol.ws.client;

import com.turing_test.mimic_roulette.protocol.enums.ItemType;
import jakarta.validation.constraints.NotNull;

/**
 * @param targetSeat handcuff 必填
 * @param swapIndex  swap 必填，剩余酒杯下标，1 ≤ swapIndex < remaining
 */
public record UseItemPayload(@NotNull ItemType itemType, Integer targetSeat, Integer swapIndex) {
}
