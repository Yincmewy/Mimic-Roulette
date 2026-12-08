package com.turing_test.mimic_roulette.protocol.ws.server;

import com.turing_test.mimic_roulette.protocol.enums.DrinkResult;

/**
 * 窥视结果，仅发给使用者
 */
public record PeekResultPayload(int cupOffset, DrinkResult result) {
}
