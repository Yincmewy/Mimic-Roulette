package com.turing_test.mimic_roulette.agent;

import com.turing_test.mimic_roulette.client.GameClient;
import com.turing_test.mimic_roulette.model.ClientIdentity;
import com.turing_test.mimic_roulette.model.DeadlineTimer;
import com.turing_test.mimic_roulette.protocol.enums.ActionType;
import com.turing_test.mimic_roulette.protocol.enums.ChatPhrase;
import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.ws.Audit;
import com.turing_test.mimic_roulette.service.WorldSolver;
import com.turing_test.mimic_roulette.protocol.enums.DrinkResult;
import com.turing_test.mimic_roulette.protocol.enums.ItemType;
import com.turing_test.mimic_roulette.protocol.ws.ServerMessage;
import com.turing_test.mimic_roulette.protocol.ws.client.ChatMessagePayload;
import com.turing_test.mimic_roulette.protocol.ws.client.PlayerActionPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.ActionResultPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.ItemUsedPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.AccuseResultPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.ChatBroadcastPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.RoomSnapshot;
import com.turing_test.mimic_roulette.protocol.ws.server.TurnStartedPayload;
import lombok.RequiredArgsConstructor;

import java.util.Comparator;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ThreadLocalRandom;

/**
 * AI 拟态客：进程内虚拟客户端，收到的报文与真人玩家视角完全一致
 */
@RequiredArgsConstructor
public class AgentClient implements GameClient {

    private final ClientIdentity identity;
    private final AgentManager agentManager;
    final DeadlineTimer chatTimer = new DeadlineTimer();
    private RoomSnapshot snapshot;
    private Integer lastPoisoner;
    // An accusation resumes the same cup under a new deadline. Only a new cup resets the budget.
    private int turnCup = -1;
    private int itemsUsed;

    void beginBridgeTurn(int cupsConsumed) {
        if (turnCup != cupsConsumed) {
            itemsUsed = 0;
            turnCup = cupsConsumed;
        }
    }

    int itemsUsed() { return itemsUsed; }

    @Override
    public ClientIdentity identity() {
        return identity;
    }

    @Override
    public void deliver(ServerMessage<?> message) {
        if (message.payload() instanceof RoomSnapshot view) {
            onSnapshot(view);
        } else if (snapshot == null) {
            return;
        } else if (message.payload() instanceof Audit.Started audit && snapshot.seats().get(snapshot.you().seatId()).alive()) {
            agentManager.scheduleVote(this, audit);
        } else if (message.payload() instanceof TurnStartedPayload turn && turn.seatId() == snapshot.you().seatId()) {
            agentManager.scheduleTurn(this, turn);
            if (!agentManager.bridgeEnabled() && ThreadLocalRandom.current().nextInt(3) == 0) {
                var option = pick(snapshot.you().chatOptions());
                Integer target = option.targetSeat();
                if (option.phraseId() == ChatPhrase.DARE_DRINK) {
                    target = pick(opponents()).seatId();
                }
                say(option, target);
            }
        } else if (message.payload() instanceof ActionResultPayload result && result.drinkerSeat() == snapshot.you().seatId()
                && result.action() == ActionType.TOAST_OTHER && result.drinkResult() == DrinkResult.POISON) {
            lastPoisoner = result.actorSeat();
            agentManager.notifyBrain(this, "action_result", result);
        } else if (message.payload() instanceof ItemUsedPayload item && agentManager.bridgeEnabled()) {
            if (item.actorSeat() == snapshot.you().seatId()) itemsUsed++;
            if (item.itemType() == ItemType.HANDCUFF && Objects.equals(item.targetSeat(), snapshot.you().seatId())) {
                agentManager.notifyBrain(this, "item_used", item);
            }
        } else if (message.payload() instanceof AccuseResultPayload accusation && accusation.targetSeat() == snapshot.you().seatId()) {
            agentManager.notifyBrain(this, "accuse_result", accusation);
        } else if (!agentManager.bridgeEnabled() && message.payload() instanceof ChatBroadcastPayload chat && Objects.equals(chat.targetSeat(), snapshot.you().seatId())
                && (chat.phraseId() == ChatPhrase.DARE_DRINK || chat.phraseId() == ChatPhrase.ASK_PEEK)) {
            replyTo(chat.seatId());
        }
    }

    private void onSnapshot(RoomSnapshot view) {
        var previous = snapshot;
        snapshot = view;
        if (agentManager.bridgeEnabled()) {
            if (previous != null) {
                view.you().chatOptions().stream()
                        .filter(o -> o.phraseId() == ChatPhrase.REMEMBER_TOAST && !previous.you().chatOptions().contains(o))
                        .findFirst().ifPresent(o -> agentManager.rememberToast(this, o));
            }
            return;
        }
        if (previous != null && ThreadLocalRandom.current().nextBoolean()) {
            view.you().chatOptions().stream()
                    .filter(option -> option.targetSeat() != null || option.phraseId() == ChatPhrase.SAW_THE_CUP)
                    .filter(option -> !previous.you().chatOptions().contains(option))
                    .findFirst().ifPresent(option -> say(option, option.targetSeat()));
        }
    }

    private void replyTo(int speaker) {
        var replies = snapshot.you().chatOptions().stream()
                .filter(option -> option.phraseId() != ChatPhrase.DARE_DRINK && option.phraseId() != ChatPhrase.ASK_PEEK)
                .filter(option -> option.targetSeat() == null || option.targetSeat() == speaker)
                .toList();
        if (!replies.isEmpty()) {
            agentManager.scheduleChat(this, snapshot.round(), replies, speaker, pick(replies));
        }
    }

    private void say(RoomSnapshot.ChatOption option, Integer target) {
        var choices = snapshot.you().chatOptions().stream()
                .filter(o -> o.targetSeat() == null || o.targetSeat().equals(target)).toList();
        agentManager.scheduleChat(this, snapshot.round(), choices, target, option);
    }

    RoomSnapshot view() { return snapshot; }

    WorldSolver.Belief belief() {
        var revealed = new LinkedHashMap<Integer, Camp>();
        snapshot.seats().forEach(seat -> {
            if (seat.revealed() != null) revealed.put(seat.seatId(), seat.revealed());
        });
        return new WorldSolver(snapshot.auditEnabled() ? 2 : 1, revealed, snapshot.auditHistory())
                .perspective(snapshot.you().seatId(), Camp.AI);
    }

    Map<String, Object> decisionState() {
        var state = new LinkedHashMap<String,Object>();
        state.put("goal", "你是隐藏AI，保护自己，淘汰真人，优先对付已识破你的真人；座位从0开始。安全自饮奖励连动。");
        var you = snapshot.you();
        state.put("self", Map.of("seatId", you.seatId(), "items", you.items(),
                "currentCup", currentCup().map(Enum::name).orElse("UNKNOWN")));
        state.put("seats", snapshot.seats());
        state.put("drinks", snapshot.drinks());
        state.put("belief", belief());
        state.put("audits", snapshot.auditHistory());
        state.put("lastChats", snapshot.recentChats().stream().skip(Math.max(0, snapshot.recentChats().size()-5)).toList());
        if (snapshot.audit() != null) state.put("topic", snapshot.audit().topic());
        if (lastPoisoner != null) state.put("lastPoisoner", lastPoisoner);
        return state;
    }

    boolean canStillSay(int round, ChatMessagePayload message) {
        return snapshot.round() == round && snapshot.you().chatOptions().stream()
                .anyMatch(option -> option.phraseId().name().equals(message.phraseId())
                        && (option.targetSeat() == null || option.targetSeat().equals(message.targetSeat())))
                && (message.targetSeat() == null || snapshot.seats().stream()
                        .anyMatch(seat -> seat.seatId() == message.targetSeat() && seat.alive()));
    }

    boolean wantsPeek() {
        return snapshot.you().items().contains(ItemType.PEEK) && snapshot.you().knowledge().isEmpty()
                && snapshot.drinks().safeLeft() > 0 && snapshot.drinks().poisonLeft() > 0
                && ThreadLocalRandom.current().nextBoolean();
    }

    private java.util.Optional<DrinkResult> currentCup() {
        var you = snapshot.you();
        boolean peekStillApplies = you.chatOptions().stream().anyMatch(o -> o.phraseId() == ChatPhrase.SAW_THE_CUP);
        if (!peekStillApplies || you.knowledge().isEmpty()) return java.util.Optional.empty();
        return java.util.Optional.of(you.knowledge().get(you.knowledge().size() - 1).result());
    }

    PlayerActionPayload chooseAction() {
        RoomSnapshot.Drinks drinks = snapshot.drinks();
        boolean toast = currentCup().map(result -> result == DrinkResult.POISON)
                .orElseGet(() -> ThreadLocalRandom.current().nextInt(drinks.remaining()) < drinks.poisonLeft());
        if (toast) {
            var targets = opponents();
            if (!targets.isEmpty()) {
                var belief = belief();
                var enemies = targets.stream().filter(s -> belief.confirmedHuman().contains(s.seatId())).toList();
                var threats = enemies.stream().filter(s -> belief.exposedTo().contains(s.seatId())).toList();
                if (!threats.isEmpty()) return new PlayerActionPayload(ActionType.TOAST_OTHER, pick(threats).seatId());
                if (!enemies.isEmpty()) return new PlayerActionPayload(ActionType.TOAST_OTHER, pick(enemies).seatId());
                var target = switch (ThreadLocalRandom.current().nextInt(3)) {
                    case 0 -> targets.stream().min(Comparator.comparingInt(RoomSnapshot.SeatView::hp)).orElseThrow();
                    case 1 -> targets.stream().filter(seat -> Objects.equals(seat.seatId(), lastPoisoner))
                            .findFirst().orElseGet(() -> pick(targets));
                    default -> pick(targets);
                };
                return new PlayerActionPayload(ActionType.TOAST_OTHER, target.seatId());
            }
        }
        return new PlayerActionPayload(ActionType.DRINK_SELF, null);
    }

    List<RoomSnapshot.SeatView> opponents() {
        return snapshot.seats().stream().filter(seat -> seat.alive() && seat.seatId() != snapshot.you().seatId()).toList();
    }

    private static <T> T pick(List<T> choices) {
        return choices.get(ThreadLocalRandom.current().nextInt(choices.size()));
    }
}
