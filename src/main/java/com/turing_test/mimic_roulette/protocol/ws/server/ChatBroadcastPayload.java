package com.turing_test.mimic_roulette.protocol.ws.server;

import com.turing_test.mimic_roulette.protocol.enums.ChatPhrase;

public record ChatBroadcastPayload(int seatId, ChatPhrase phraseId, Integer targetSeat, String content, long ts) {
}
