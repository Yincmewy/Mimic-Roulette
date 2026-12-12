package com.turing_test.mimic_roulette.protocol.ws.server;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.ws.Audit;
import com.turing_test.mimic_roulette.protocol.enums.ChatPhrase;
import com.turing_test.mimic_roulette.protocol.enums.DrinkResult;
import com.turing_test.mimic_roulette.protocol.enums.GameState;
import com.turing_test.mimic_roulette.protocol.enums.ItemType;

import java.util.List;
import java.util.Map;

/**
 * room_snapshot 全量快照，由 SnapshotAssembler 按视角组装
 *
 * @param you     仅玩家视角存在
 * @param godView 仅大屏视角存在
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record RoomSnapshot(
        String roomId,
        GameState state,
        Long deadline,
        int round,
        Integer currentTurnSeat,
        Drinks drinks,
        Lobby lobby,
        List<SeatView> seats,
        List<ChatBroadcastPayload> recentChats,
        boolean auditEnabled,
        Audit.Started audit,
        String auditCaption,
        List<Audit.Result> auditHistory,
        YouView you,
        GodView godView
) {

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Lobby(int humanJoined, int humanSlots, List<String> aiNicknames) {
    }

    public record Drinks(int total, int remaining, int safeLeft, int poisonLeft, boolean currentDoubled) {
    }

    /**
     * @param revealed 被揭面 / 指认失败 / 游戏结束后才有值
     */
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record SeatView(
            int seatId,
            String nickname,
            int hp,
            int maxHp,
            boolean alive,
            boolean connected,
            int itemCount,
            boolean handcuffed,
            boolean accuseUsed,
            boolean isTyping,
            Camp revealed
    ) {
    }

    public record ChatOption(ChatPhrase phraseId, String content, Integer targetSeat) {
    }

    public record YouView(int seatId, List<ItemType> items, int accuseLeft, List<Knowledge> knowledge,
                          List<ChatOption> chatOptions, Audit.Choice auditChoice) {
    }

    /**
     * @param cupOffset 相对当前杯的偏移，每喝掉一杯减 1
     */
    public record Knowledge(int round, int cupOffset, DrinkResult result, ItemType via) {
    }

    public record GodView(
            List<DrinkResult> drinksQueue,
            Map<Integer, Camp> camps,
            Map<Integer, List<ItemType>> seatItems,
            List<AiThoughtPayload> aiThoughts
    ) {
    }
}
