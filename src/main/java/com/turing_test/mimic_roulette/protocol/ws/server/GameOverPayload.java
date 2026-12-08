package com.turing_test.mimic_roulette.protocol.ws.server;

import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.enums.DrinkResult;
import com.turing_test.mimic_roulette.protocol.enums.EndReason;

import java.util.List;

public record GameOverPayload(Camp winner, EndReason reason, List<FinalSeat> seats, List<Highlight> highlights) {

    public record FinalSeat(int seatId, String nickname, Camp camp, boolean alive, int hp) {
    }

    /**
     * AI 撒谎高光时刻：公开发言与内心 OS 的反差
     */
    public record Highlight(int seatId, int round, String publicChat, String innerThought, DrinkResult truth) {
    }
}
