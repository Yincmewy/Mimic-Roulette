package com.turing_test.mimic_roulette.agent;

import com.turing_test.mimic_roulette.client.ClientRegistry;
import com.turing_test.mimic_roulette.common.BizException;
import com.turing_test.mimic_roulette.common.Tokens;
import com.turing_test.mimic_roulette.model.ClientIdentity;
import com.turing_test.mimic_roulette.model.ClientRole;
import com.turing_test.mimic_roulette.model.Room;
import com.turing_test.mimic_roulette.model.Seat;
import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.enums.ActionType;
import com.turing_test.mimic_roulette.protocol.enums.ChatPhrase;
import com.turing_test.mimic_roulette.protocol.ws.client.AccuseAiPayload;
import com.turing_test.mimic_roulette.protocol.ws.Audit;
import com.turing_test.mimic_roulette.protocol.ws.ServerEvent;
import com.turing_test.mimic_roulette.protocol.ws.client.PlayerActionPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.AiThoughtPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.RoomSnapshot;
import com.turing_test.mimic_roulette.service.RoomBroadcaster;
import com.turing_test.mimic_roulette.protocol.enums.GameState;
import com.turing_test.mimic_roulette.protocol.enums.ItemType;
import com.turing_test.mimic_roulette.protocol.ws.ClientEvent;
import com.turing_test.mimic_roulette.protocol.ws.ClientMessage;
import com.turing_test.mimic_roulette.protocol.ws.client.ChatMessagePayload;
import com.turing_test.mimic_roulette.protocol.ws.client.UseItemPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.TurnStartedPayload;
import com.turing_test.mimic_roulette.service.NicknameGenerator;
import com.turing_test.mimic_roulette.service.RoomManager;
import com.turing_test.mimic_roulette.ws.router.EventRouter;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.annotation.Lazy;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.stereotype.Service;
import tools.jackson.databind.json.JsonMapper;

import java.util.concurrent.ThreadLocalRandom;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * AI 拟态客的创建与动作出口
 */
@Slf4j
@Service
public class AgentManager {

    private final ClientRegistry clientRegistry;
    private final EventRouter eventRouter;
    private final JsonMapper jsonMapper;

    private final RoomManager rooms;
    private final TaskScheduler scheduler;
    private final NicknameGenerator names;
    private final ModelGateway models;
    private final AiBrainClient brain;
    private static final List<String> PERSONAS = List.of("college_bro", "gambler", "fake_newbie");
    private static final double AUDIT_ABSTAIN_CHANCE = 0.10;
    private final RoomBroadcaster broadcaster;

    // EventRouter -> GameService -> AgentManager -> EventRouter 存在循环依赖，此处延迟注入
    public AgentManager(ClientRegistry clientRegistry, @Lazy EventRouter eventRouter, JsonMapper jsonMapper,
                        RoomManager rooms, TaskScheduler scheduler, NicknameGenerator names,
                        ModelGateway models, RoomBroadcaster broadcaster, AiBrainClient brain) {
        this.brain = brain;
        this.models = models;
        this.broadcaster = broadcaster;
        this.names = names;
        this.rooms = rooms;
        this.scheduler = scheduler;
        this.clientRegistry = clientRegistry;
        this.eventRouter = eventRouter;
        this.jsonMapper = jsonMapper;
    }

    /** 创建一个 AI 拟态客并入座 */
    public Seat spawn(Room room) {
        int index = room.getSeats().size() - room.humanJoined();
        String nickname = index < room.getAiNicknames().size() ? room.getAiNicknames().get(index) : names.draw(room);
        Seat seat = new Seat(room.getSeats().size(), Tokens.playerToken(), nickname, Camp.AI);
        seat.setConnected(true);
        room.getSeats().add(seat);
        ClientIdentity identity = new ClientIdentity(room.getRoomId(), ClientRole.PLAYER, seat.getToken());
        clientRegistry.register(new AgentClient(identity, this));
        return seat;
    }

    boolean bridgeEnabled() { return brain.enabled(); }

    void notifyBrain(AgentClient agent, String event, Object payload) {
        if (brain.enabled()) brain.eventHook(agent.identity().roomId(), agent.view().you().seatId(), event, payload);
    }

    void scheduleTurn(AgentClient agent, TurnStartedPayload turn) {
        Room room = rooms.getRoom(agent.identity().roomId());
        if (brain.enabled()) {
            agent.beginBridgeTurn(room.getCupsConsumed());
            requestStep(agent, room, turn);
        } else {
            scheduleLegacyTurn(agent, room, turn);
        }
    }

    private void requestStep(AgentClient agent, Room room, TurnStartedPayload turn) {
        String persona = PERSONAS.get(turn.seatId() % PERSONAS.size());
        brain.decide(agent.view(), persona, agent.itemsUsed()).thenAcceptAsync(decision -> {
            synchronized (room) {
                if (!currentTurn(room, turn) || scheduler.getClock().millis() >= turn.deadline()) return;
                if (decision == null) {
                    fallbackTurn(agent, room, turn);
                    return;
                }
                // Space our approved public lines across both item and drink steps.
                long wait = Math.max(0, room.getSeats().get(turn.seatId()).getLastChatAt() + 1600 - scheduler.getClock().millis());
                scheduleTurnCommand(room, turn, wait, () -> {
                    if (scheduler.getClock().millis() < turn.deadline() && !applyStep(agent, room, turn, decision)) {
                        log.warn("AI bridge action rejected; using Java decision, seat={}", turn.seatId());
                        fallbackTurn(agent, room, turn);
                    }
                });
            }
        });
    }

    private void fallbackTurn(AgentClient agent, Room room, TurnStartedPayload turn) {
        if (agent.itemsUsed() == 0) scheduleLegacyTurn(agent, room, turn);
        else scheduleDrink(agent, room, turn);
    }

    private boolean applyStep(AgentClient agent, Room room, TurnStartedPayload turn, AiBrainClient.Decision choice) {
        int seat = turn.seatId();
        Integer target = choice.targetSeat();
        switch (choice.actionType()) {
            case "use_item" -> {
                if (agent.itemsUsed() >= 2 || !dispatch(agent, ClientEvent.USE_ITEM,
                        new UseItemPayload(choice.item(), target, choice.swapIndex()))) return false;
                publishThought(room, seat, choice.innerThought());
                if (choice.item() == ItemType.PEEK) sayPreset(agent, room, ChatPhrase.SAW_THE_CUP, null);
                if (currentTurn(room, turn)) requestStep(agent, room, turn);
            }
            case "accuse_ai" -> {
                if (!dispatch(agent, ClientEvent.ACCUSE_AI, new AccuseAiPayload(target))) return false;
                publishThought(room, seat, choice.innerThought());
            }
            case "DRINK_SELF", "TOAST_OTHER" -> {
                var action = new PlayerActionPayload(ActionType.valueOf(choice.actionType()), target);
                if (target != null && agent.opponents().stream().noneMatch(s -> s.seatId() == target)) return false;
                if (!choice.chatLines().isEmpty() || choice.isBluff()) {
                    sayPreset(agent, room, target == null ? ChatPhrase.YOUR_CALL : ChatPhrase.DARE_DRINK, target);
                }
                room.prepareHighlight(seat, choice.innerThought(), choice.isBluff(), choice.dramaScore());
                try {
                    if (!dispatch(agent, ClientEvent.PLAYER_ACTION, action)) return false;
                } finally {
                    room.clearPendingHighlight();
                }
                publishThought(room, seat, choice.innerThought());
            }
            default -> { return false; }
        }
        return true;
    }

    private void sayPreset(AgentClient agent, Room room, ChatPhrase phrase, Integer target) {
        var message = new ChatMessagePayload(phrase.name(), target);
        var you = agent.view().you();
        if (scheduler.getClock().millis() - room.getSeats().get(you.seatId()).getLastChatAt() >= 1600
                && agent.canStillSay(room.getRound(), message)) {
            dispatch(agent, ClientEvent.CHAT_MESSAGE, message);
        }
    }

    void rememberToast(AgentClient agent, RoomSnapshot.ChatOption option) {
        var room = rooms.getRoom(agent.identity().roomId());
        int round = room.getRound();
        long lastChat = room.getSeats().get(agent.view().you().seatId()).getLastChatAt();
        long delay = Math.max(0, lastChat + 1600 - scheduler.getClock().millis());
        agent.chatTimer.arm(scheduler, room, scheduler.getClock().instant().plusMillis(delay), () -> {
            if (room.getState() != GameState.GAME_OVER && room.getRound() == round) sayPreset(agent, room, option.phraseId(), option.targetSeat());
        });
    }

    private void scheduleLegacyTurn(AgentClient agent, Room room, TurnStartedPayload turn) {
        var view = agent.view();
        Map<String,UseItemPayload> items = new LinkedHashMap<>();
        for (ItemType type : view.you().items()) {
            switch (type) {
                case PEEK -> items.put("peek", new UseItemPayload(type, null, null));
                case DOUBLE -> {
                    if (!view.drinks().currentDoubled()) items.put("double", new UseItemPayload(type, null, null));
                }
                case SWAP -> {
                    for (int i = 1; i < view.drinks().remaining(); i++)
                        items.put("swap_" + i, new UseItemPayload(type, null, i));
                }
                case HANDCUFF -> agent.opponents().stream().filter(s -> !s.handcuffed()).forEach(s ->
                        items.put("cuff_" + s.seatId(), new UseItemPayload(type, s.seatId(), null)));
            }
        }
        var labels = new LinkedHashMap<String,String>();
        labels.put("pass", "保留道具");
        items.forEach((id, item) -> labels.put(id, jsonMapper.writeValueAsString(item)));
        String fallback = agent.wantsPeek() ? "peek" : "pass";
        var decision = models.decide(agent.decisionState(), "行动前使用哪个道具？", labels, fallback);
        long timeLeft = turn.deadline() - scheduler.getClock().millis();
        long delay = brain.enabled() && decision.isDone() ? 0 : thinkingDelay();
        scheduleTurnCommand(room, turn, Math.min(delay, Math.max(0, timeLeft / 2)), () -> {
            var item = items.get(decision.getNow(fallback));
            if (item != null) dispatch(agent, ClientEvent.USE_ITEM, item);
            scheduleDrink(agent, room, turn);
        });
    }

    private void scheduleDrink(AgentClient agent, Room room, TurnStartedPayload turn) {
        Map<String,PlayerActionPayload> actions = new LinkedHashMap<>();
        Map<String,String> labels = new LinkedHashMap<>();
        actions.put("self", new PlayerActionPayload(ActionType.DRINK_SELF, null));
        labels.put("self", "自己喝");
        var view = agent.view();
        boolean canDouble = view.you().items().contains(ItemType.DOUBLE) && !view.drinks().currentDoubled()
                && (!brain.enabled() || agent.itemsUsed() < 2);
        for (var target : agent.opponents()) {
            int id = target.seatId();
            var toast = new PlayerActionPayload(ActionType.TOAST_OTHER, id);
            actions.put("toast_" + id, toast);
            labels.put("toast_" + id, "敬给座位 " + id);
            if (canDouble) {
                actions.put("double_" + id, toast);
                labels.put("double_" + id, "先烈酒加倍再敬给座位 " + id);
            }
        }
        var local = agent.chooseAction();
        String fallback = local.targetSeat() == null ? "self" : "toast_" + local.targetSeat();
        var choice = models.decide(agent.decisionState(), "选择这杯酒的行动。利用已知杯底和对账证据。", labels, fallback);
        // Local choices are already available on bridge failure. Preserve normal legacy pacing.
        scheduleTurnCommand(room, turn, brain.enabled() && choice.isDone() ? 0 : thinkingDelay(), () -> {
            String id = choice.getNow(fallback);
            if (id.startsWith("double_")) dispatch(agent, ClientEvent.USE_ITEM, new UseItemPayload(ItemType.DOUBLE, null, null));
            if (dispatch(agent, ClientEvent.PLAYER_ACTION, actions.get(id))) {
                performLine(room, turn.seatId(), actions.get(id));
            }
        });
    }

    private static long thinkingDelay() {
        return ThreadLocalRandom.current().nextLong(3050, 3701);
    }

    private void performLine(Room room, int seat, PlayerActionPayload action) {
        String fallback = action.targetSeat() == null ? "这杯我先尝尝。" : "这杯算我请的。";
        int candidate = room.getHighlightCandidates().size() - 1;
        models.narrate("给虚构的酒客配一句俏皮的舞台旁白。", Map.of("seatId",seat,"action",action), fallback)
                .thenAccept(line -> {
                    synchronized (room) {
                        if (room.getState() == GameState.GAME_OVER) return;
                        room.narrateHighlight(candidate, line);
                        publishThought(room, seat, line);
                    }
                });
    }

    private void publishThought(Room room, int seat, String line) {
        if (line == null || line.isBlank()) return;
        var caption = new AiThoughtPayload(seat, line, scheduler.getClock().millis());
        if (room.getCommentary().size() >= 10) room.getCommentary().removeFirst();
        room.getCommentary().addLast(caption);
        broadcaster.toScreens(room, ServerEvent.AI_THOUGHT, caption);
    }

    void scheduleVote(AgentClient agent, Audit.Started audit) {
        // 允许 AI 和真人一样等到截止，避免弃权记录直接证明某席是真人。
        if (ThreadLocalRandom.current().nextDouble() < AUDIT_ABSTAIN_CHANCE) return;
        var room = rooms.getRoom(agent.identity().roomId());
        int actor = audit.topic().actorSeat();
        var belief = agent.belief();
        String fallback = belief.confirmedHuman().contains(actor) ? "DOUBT" : belief.confirmedAi().contains(actor)
                || ThreadLocalRandom.current().nextBoolean() ? "TRUST" : "DOUBT";
        var decision = models.decide(agent.decisionState(),
                "选择暗票。酒保从票多的一方抽一人，平票时双方都可抽，再配一名异阵营酒客。亮票后两席都会被公布。",
                Map.of("TRUST", "信任行动者", "DOUBT", "怀疑行动者"), fallback);
        scheduler.schedule(() -> {
            synchronized (room) {
                if (room.getAudit() != null && room.getAudit().auditId() == audit.auditId()
                        && scheduler.getClock().millis() < audit.deadline()) {
                    var choice = Audit.Choice.valueOf(decision.getNow(fallback));
                    dispatch(agent, ClientEvent.AUDIT_VOTE, new Audit.Vote(audit.auditId(), choice));
                }
            }
        }, scheduler.getClock().instant().plusMillis(thinkingDelay()));
    }

    private boolean currentTurn(Room room, TurnStartedPayload turn) {
        return room.getState() == GameState.PLAYER_TURN && room.getCurrentTurnSeat() == turn.seatId()
                && room.getDeadline() == turn.deadline();
    }

    private void scheduleTurnCommand(Room room, TurnStartedPayload turn, long delay, Runnable command) {
        long timeLeft = turn.deadline() - scheduler.getClock().millis();
        long wait = Math.min(delay, Math.max(0, timeLeft - 150));
        scheduler.schedule(() -> {
            synchronized (room) {
                if (currentTurn(room, turn)) {
                    command.run();
                }
            }
        }, scheduler.getClock().instant().plusMillis(wait));
    }

    void scheduleChat(AgentClient agent, int round, List<RoomSnapshot.ChatOption> options, Integer target,
                      RoomSnapshot.ChatOption local) {
        Room room = rooms.getRoom(agent.identity().roomId());
        var labels = new LinkedHashMap<String,String>();
        options.forEach(o -> labels.put(o.phraseId().name(), o.content()));
        String fallback = local.phraseId().name();
        String task = target == null ? "选一句公共发言" : "选一句对座位 " + target + " 的发言";
        var decision = models.decide(agent.decisionState(), task, labels, fallback);
        long delay = ThreadLocalRandom.current().nextLong(750, 2401);
        agent.chatTimer.arm(scheduler, room, scheduler.getClock().instant().plusMillis(delay), () -> {
            var chat = new ChatMessagePayload(decision.getNow(fallback), target);
            if (agent.canStillSay(round, chat)) {
                dispatch(agent, ClientEvent.CHAT_MESSAGE, chat);
            }
        });
    }

    /** AI 发起动作：与真人走同一套路由与校验 */
    public boolean dispatch(AgentClient agent, String event, Object payload) {
        ClientMessage message = new ClientMessage(event, null, jsonMapper.valueToTree(payload));
        try {
            eventRouter.dispatch(agent, message);
            return true;
        } catch (BizException e) {
            log.warn("AI 动作被拒 room={} event={} code={}", agent.identity().roomId(), event, e.getCode());
            return false;
        }
    }
}
