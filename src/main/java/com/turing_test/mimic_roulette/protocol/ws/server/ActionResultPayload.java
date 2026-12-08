package com.turing_test.mimic_roulette.protocol.ws.server;

import com.turing_test.mimic_roulette.protocol.enums.ActionType;
import com.turing_test.mimic_roulette.protocol.enums.DrinkResult;

/**
 * @param timeout 倒计时到期被强制自饮
 */
public record ActionResultPayload(
        int actorSeat,
        ActionType action,
        int drinkerSeat,
        DrinkResult drinkResult,
        boolean doubled,
        int damage,
        int hpAfter,
        boolean eliminated,
        boolean extraTurn,
        boolean drawnItem,
        boolean timeout
) {
}
