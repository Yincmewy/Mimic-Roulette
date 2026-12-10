package com.turing_test.mimic_roulette.service;

import com.turing_test.mimic_roulette.model.Room;
import com.turing_test.mimic_roulette.model.Seat;
import com.turing_test.mimic_roulette.protocol.enums.ActionType;
import com.turing_test.mimic_roulette.protocol.enums.ChatPhrase;
import com.turing_test.mimic_roulette.protocol.enums.DrinkResult;
import com.turing_test.mimic_roulette.protocol.enums.GameState;
import com.turing_test.mimic_roulette.protocol.ws.server.RoomSnapshot.ChatOption;

import java.util.ArrayList;
import java.util.List;

import static com.turing_test.mimic_roulette.protocol.enums.ChatPhrase.*;

final class ChatPresets {
    private static final List<ChatPhrase> COMMON = List.of(DARE_DRINK, TRUST_YOU, DOUBT_IT, WAIT_AND_SEE, YOUR_CALL);

    private ChatPresets() {}

    static List<ChatOption> available(Room room, Seat speaker) {
        if (!speaker.isAlive() || room.getState() == GameState.GAME_OVER) {
            return List.of();
        }
        List<ChatOption> options = new ArrayList<>();
        Integer peek = room.getPeekSeat();
        if (room.getState() == GameState.PLAYER_TURN && peek != null) {
            options.add(peek == speaker.getSeatId() ? option(SAW_THE_CUP, null) : option(ASK_PEEK, peek));
        }
        var drink = room.getLastDrink();
        if (drink != null && drink.action() == ActionType.TOAST_OTHER && drink.drinkerSeat() == speaker.getSeatId()
                && room.findBySeatId(drink.actorSeat()).filter(Seat::isAlive).isPresent()) {
            options.add(option(drink.drinkResult() == DrinkResult.POISON ? REMEMBER_TOAST : LUCKY_TOAST, drink.actorSeat()));
        }
        COMMON.forEach(phrase -> options.add(option(phrase, null)));
        return List.copyOf(options);
    }

    private static ChatOption option(ChatPhrase phrase, Integer target) {
        return new ChatOption(phrase, phrase.content, target);
    }
}
