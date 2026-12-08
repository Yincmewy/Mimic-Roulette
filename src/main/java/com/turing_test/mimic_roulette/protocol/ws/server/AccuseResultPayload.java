package com.turing_test.mimic_roulette.protocol.ws.server;

import com.turing_test.mimic_roulette.protocol.enums.Camp;

public record AccuseResultPayload(
        int accuserSeat,
        int targetSeat,
        boolean success,
        Camp targetCamp,
        int accuserHpAfter,
        boolean targetEliminated,
        boolean accuserEliminated
) {
}
