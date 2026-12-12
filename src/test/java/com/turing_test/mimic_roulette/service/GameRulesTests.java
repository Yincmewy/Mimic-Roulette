package com.turing_test.mimic_roulette.service;

import com.turing_test.mimic_roulette.agent.AgentManager;
import com.turing_test.mimic_roulette.agent.ModelGateway;
import com.turing_test.mimic_roulette.config.MimicProperties;
import com.turing_test.mimic_roulette.common.BizException;
import com.turing_test.mimic_roulette.common.ErrorCode;
import com.turing_test.mimic_roulette.model.ClientIdentity;
import com.turing_test.mimic_roulette.model.Cup;
import com.turing_test.mimic_roulette.model.ClientRole;
import com.turing_test.mimic_roulette.model.Room;
import com.turing_test.mimic_roulette.model.Seat;
import com.turing_test.mimic_roulette.protocol.enums.ActionType;
import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.enums.DrinkResult;
import com.turing_test.mimic_roulette.protocol.enums.EndReason;
import com.turing_test.mimic_roulette.protocol.enums.GameState;
import com.turing_test.mimic_roulette.protocol.enums.ItemType;
import com.turing_test.mimic_roulette.protocol.ws.ServerEvent;
import com.turing_test.mimic_roulette.protocol.ws.Audit;
import com.turing_test.mimic_roulette.protocol.ws.client.AccuseAiPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.ChatMessagePayload;
import com.turing_test.mimic_roulette.protocol.ws.client.PlayerActionPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.UseItemPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.AccuseResultPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.ActionResultPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.GameOverPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.RoomSnapshot;
import com.turing_test.mimic_roulette.protocol.ws.server.TurnStartedPayload;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.scheduling.TaskScheduler;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ScheduledFuture;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class GameRulesTests {
    private final Room room = new Room("1234", "screen", 2);
    private final TaskScheduler scheduler = mock(TaskScheduler.class);
    private final RoomBroadcaster broadcaster = mock(RoomBroadcaster.class);
    private final ModelGateway models = mock(ModelGateway.class);
    private final RoundService rounds = new RoundService(broadcaster, mock(RoomManager.class), scheduler,
            new MimicProperties("", List.of(), 2, 2), models);
    private final GameService game = new GameService(broadcaster, mock(AgentManager.class), rounds, scheduler);
    private final SnapshotAssembler snapshots = new SnapshotAssembler();
    private Instant now = Instant.parse("2026-12-08T00:00:00Z");
    private Instant nextDeadline;
    private Runnable nextTask;

    @BeforeEach
    void startTurn() {
        when(models.narrate(anyString(), any(), anyString())).thenAnswer(call ->
                java.util.concurrent.CompletableFuture.completedFuture(call.getArgument(2)));
        when(scheduler.getClock()).thenAnswer(call -> Clock.fixed(now, ZoneOffset.UTC));
        when(scheduler.schedule(any(Runnable.class), any(Instant.class))).thenAnswer(call -> {
            nextTask = call.getArgument(0);
            nextDeadline = call.getArgument(1);
            return mock(ScheduledFuture.class);
        });
        for (int id = 0; id < Room.TABLE_SIZE; id++) {
            room.getSeats().add(new Seat(id, "token" + id, "player" + id, id < 2 ? Camp.HUMAN : Camp.AI));
        }
        rounds.newRound(room, 0, false);
        advance();
        room.getSeats().forEach(seat -> seat.getItems().clear());
    }

    private void advance() {
        now = nextDeadline;
        nextTask.run();
    }

    private Seat seat(int id) {
        return room.getSeats().get(id);
    }

    private ClientIdentity player(int id) {
        return new ClientIdentity(room.getRoomId(), ClientRole.PLAYER, seat(id).getToken());
    }

    private void self(int id) {
        game.playerAction(room, player(id), new PlayerActionPayload(ActionType.DRINK_SELF, null)).run();
    }

    private void toast(int from, int to) {
        game.playerAction(room, player(from), new PlayerActionPayload(ActionType.TOAST_OTHER, to)).run();
    }

    private void item(int id, ItemType type, Integer target, Integer index) {
        game.useItem(room, player(id), new UseItemPayload(type, target, index)).run();
    }

    private Runnable accuse(int from, int to) {
        return game.accuseAi(room, player(from), new AccuseAiPayload(to));
    }

    private void moveCup(DrinkResult result, int to) {
        List<DrinkResult> queue = snapshots.forScreen(room).godView().drinksQueue();
        Collections.swap(room.getDrinks(), queue.indexOf(result), to);
    }

    private <T> T lastEvent(String name, Class<T> type) {
        ArgumentCaptor<Object> payload = ArgumentCaptor.forClass(Object.class);
        verify(broadcaster, atLeastOnce()).broadcast(same(room), eq(name), payload.capture());
        return type.cast(payload.getValue());
    }

    private static void rejected(ErrorCode code, Runnable command) {
        assertThatThrownBy(command::run).isInstanceOfSatisfying(BizException.class,
                error -> assertThat(error.getCode()).isEqualTo(code));
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void auditHidesVotesUntilDeadlineAndResumesTurnOrRoundOnce(boolean lastCup) {
        toast(0, 1);
        advance();
        if (lastCup) room.getDrinks().subList(1, room.getDrinks().size()).clear();
        toast(1, 2);
        advance();
        assertThat(room.getState()).isEqualTo(GameState.AUDIT_VOTE);
        assertThat(nextDeadline).isEqualTo(now.plusSeconds(10));
        Runnable expire = nextTask;
        var vote = new Audit.Vote(1, Audit.Choice.TRUST);
        for (int id = 0; id < 4; id++) {
            game.auditVote(room, player(id), vote).run();
            game.auditVote(room, player(id), vote).run();
            assertThat(snapshots.forPlayer(room, seat(id).getToken()).you().auditChoice()).isEqualTo(Audit.Choice.TRUST);
            if (id < 3) assertThat(snapshots.forPlayer(room, seat(id+1).getToken()).you().auditChoice()).isNull();
        }
        rejected(ErrorCode.INVALID_STATE, () -> game.auditVote(room, player(0), new Audit.Vote(1, Audit.Choice.DOUBT)));
        rejected(ErrorCode.INVALID_STATE, () -> game.auditVote(room, player(0), new Audit.Vote(9, Audit.Choice.TRUST)));
        assertThat(snapshots.forScreen(room).auditHistory()).isEmpty();
        assertThat(snapshots.forScreen(room).you()).isNull();
        now = nextDeadline;
        rejected(ErrorCode.INVALID_STATE, () -> game.auditVote(room, player(0), vote));
        expire.run();
        expire.run();
        assertThat(room.getAuditHistory()).hasSize(1);
        var result = room.getAuditHistory().get(0);
        assertThat(result.votes()).containsExactly("TRUST", "TRUST", "TRUST", "TRUST");
        assertThat(result.aiCount()).isOne();
        assertThat(result.checkedSeats()).extracting(id -> seat(id).getCamp())
                .containsExactlyInAnyOrder(Camp.HUMAN, Camp.AI);
        assertThat(room.getState()).isEqualTo(lastCup ? GameState.ROUND_INTRO : GameState.PLAYER_TURN);
        assertThat(nextDeadline).isEqualTo(now.plusSeconds(lastCup ? 3 : 25));
        assertThat(snapshots.forPlayer(room, seat(1).getToken()).you().auditChoice()).isNull();
    }

    @Test
    void onlyAiSeatsVotingStillGivesAMixedClueAndARevealPreventsPublicSolution() {
        toast(0, 1);
        advance();
        toast(1, 2);
        advance();
        var vote = new Audit.Vote(1, Audit.Choice.TRUST);
        game.auditVote(room, player(2), vote).run();
        game.auditVote(room, player(3), vote).run();
        advance();
        var result = lastEvent(ServerEvent.AUDIT_RESULT, Audit.Result.class);
        assertThat(result.votes()).containsExactly("ABSTAIN", "ABSTAIN", "TRUST", "TRUST");
        assertThat(result.checkedSeats()).extracting(id -> seat(id).getCamp())
                .containsExactlyInAnyOrder(Camp.HUMAN, Camp.AI);
        assertThat(result.aiCount()).isOne();

        accuse(0, 3).run();
        advance();
        assertThat(seat(3).getRevealed()).isEqualTo(Camp.AI);
        toast(2, 0);
        advance();
        toast(0, 1);
        advance();
        assertThat(room.getState()).isEqualTo(GameState.PLAYER_TURN);
        assertThat(room.getAuditHistory()).containsExactly(result);
    }

    @Test
    void contextPhrasesUsePublicEventsAndExpireWhenTheCupChanges() {
        var ask = new ChatMessagePayload("ASK_PEEK", 0);
        rejected(ErrorCode.BAD_REQUEST, () -> game.chat(room, player(1), ask));
        seat(0).getItems().addAll(List.of(ItemType.PEEK, ItemType.SWAP, ItemType.PEEK));
        item(0, ItemType.PEEK, null, null);
        assertThat(snapshots.forPlayer(room, seat(1).getToken()).you().chatOptions())
                .isEqualTo(snapshots.forPlayer(room, seat(2).getToken()).you().chatOptions());
        rejected(ErrorCode.INVALID_TARGET, () -> game.chat(room, player(1), new ChatMessagePayload("ASK_PEEK", 2)));
        game.chat(room, player(1), ask).run();
        item(0, ItemType.SWAP, null, 1);
        rejected(ErrorCode.BAD_REQUEST, () -> game.chat(room, player(2), ask));

        moveCup(DrinkResult.POISON, 0);
        item(0, ItemType.PEEK, null, null);
        toast(0, 2);
        rejected(ErrorCode.BAD_REQUEST, () -> game.chat(room, player(2), ask));
        var comeback = new ChatMessagePayload("REMEMBER_TOAST", 0);
        game.chat(room, player(2), comeback).run();
        rejected(ErrorCode.BAD_REQUEST, () -> game.chat(room, player(3), comeback));
        advance();
        self(1);
        rejected(ErrorCode.BAD_REQUEST, () -> game.chat(room, player(2), comeback));
        seat(3).setAlive(false);
        assertThat(snapshots.forPlayer(room, seat(3).getToken()).you().chatOptions()).isEmpty();
        rejected(ErrorCode.FORBIDDEN, () -> game.chat(room, player(3), new ChatMessagePayload("TRUST_YOU", null)));
    }

    @Test
    void acceptedActionInvalidatesAlreadyQueuedDeadlineAndLateClicks() {
        Runnable queued = nextTask;
        now = nextDeadline.minusMillis(1);
        synchronized (room) {
            toast(0, 1);
        }
        now = now.plusMillis(1);
        queued.run();
        rejected(ErrorCode.INVALID_STATE, () -> self(0));
        assertThat(room.getCupsConsumed()).isOne();
        assertThat(room.getDrinks()).hasSize(5);
        verify(broadcaster, times(1)).broadcast(same(room), eq(ServerEvent.ACTION_RESULT), any());
    }

    @Test
    void expiredCommandsLoseToForcedSelfDrinkEvenWhileTheTimerIsQueued() {
        moveCup(DrinkResult.POISON, 0);
        seat(0).getItems().add(ItemType.DOUBLE);
        now = nextDeadline;
        rejected(ErrorCode.INVALID_STATE, () -> toast(0, 1));
        rejected(ErrorCode.INVALID_STATE, () -> item(0, ItemType.DOUBLE, null, null));
        rejected(ErrorCode.INVALID_STATE, () -> accuse(1, 2).run());
        assertThat(seat(1).getAccuseLeft()).isOne();
        assertThat(seat(0).getItems()).containsExactly(ItemType.DOUBLE);
        advance();
        ActionResultPayload result = lastEvent(ServerEvent.ACTION_RESULT, ActionResultPayload.class);
        assertThat(result.timeout()).isTrue();
        assertThat(result.drinkerSeat()).isZero();
        assertThat(seat(0).getHp()).isEqualTo(2);
        assertThat(seat(1).getHp()).isEqualTo(3);
        assertThat(room.getDrinks()).hasSize(5);
    }

    @ParameterizedTest
    @ValueSource(ints = {2, 12})
    void accusationResumesTheSameExtraTurnWithTimeRemainingAtAcceptance(int secondsLeft) {
        moveCup(DrinkResult.SAFE, 0);
        self(0);
        advance();
        assertThat(lastEvent(ServerEvent.TURN_STARTED, TurnStartedPayload.class).extraTurn()).isTrue();
        Runnable interruptedTimeout = nextTask;
        now = nextDeadline.minusSeconds(secondsLeft);
        Runnable accepted = accuse(1, 0);
        now = now.plusSeconds(1); // 回执发送也会占用时间
        accepted.run();
        rejected(ErrorCode.ACCUSE_BUSY, () -> accuse(0, 2).run());
        rejected(ErrorCode.INVALID_STATE, () -> self(0));
        interruptedTimeout.run();
        assertThat(room.getState()).isEqualTo(GameState.ACCUSE_FREEZE);
        assertThat(nextDeadline).isEqualTo(now.plusSeconds(4));
        advance();
        assertThat(seat(1).getHp()).isOne();
        assertThat(seat(0).getRevealed()).isEqualTo(Camp.HUMAN);
        assertThat(room.getCurrentTurnSeat()).isZero();
        assertThat(nextDeadline).isEqualTo(now.plusSeconds(Math.max(5, secondsLeft)));
        assertThat(lastEvent(ServerEvent.TURN_STARTED, TurnStartedPayload.class).extraTurn()).isTrue();
        rejected(ErrorCode.ACCUSE_USED, () -> accuse(1, 2).run());
        assertThat(room.getDrinks()).hasSize(5);
        assertThat(seat(0).getItems()).hasSize(1);
    }

    @Test
    void doublingFollowsTheCupThroughASwapAndIsConsumedWithIt() {
        moveCup(DrinkResult.POISON, 0);
        moveCup(DrinkResult.SAFE, 1);
        seat(0).getItems().addAll(List.of(ItemType.PEEK, ItemType.DOUBLE, ItemType.SWAP, ItemType.DOUBLE));
        Instant turnDeadline = nextDeadline;
        item(0, ItemType.PEEK, null, null);
        item(0, ItemType.DOUBLE, null, null);
        rejected(ErrorCode.ALREADY_DOUBLED, () -> item(0, ItemType.DOUBLE, null, null));
        rejected(ErrorCode.INVALID_TARGET, () -> item(0, ItemType.SWAP, null, 0));
        item(0, ItemType.SWAP, null, 1);
        assertThat(nextDeadline).isEqualTo(turnDeadline);
        assertThat(snapshots.forPlayer(room, seat(0).getToken()).drinks().currentDoubled()).isFalse();
        assertThat(seat(0).getKnowledge().get(0).result()).isEqualTo(DrinkResult.POISON);
        self(0);
        assertThat(seat(0).getKnowledge()).isEmpty();
        assertThat(lastEvent(ServerEvent.ACTION_RESULT, ActionResultPayload.class).doubled()).isFalse();
        advance();
        assertThat(snapshots.forScreen(room).drinks().currentDoubled()).isTrue();
        rejected(ErrorCode.ALREADY_DOUBLED, () -> item(0, ItemType.DOUBLE, null, null));
        toast(0, 1);
        assertThat(seat(1).getHp()).isOne();
        assertThat(lastEvent(ServerEvent.ACTION_RESULT, ActionResultPayload.class).damage()).isEqualTo(2);
        assertThat(snapshots.forScreen(room).drinks().currentDoubled()).isFalse();
    }

    @Test
    void losingTheActingPlayerDuringAccusationSkipsBothDeadAndCuffedSeats() {
        seat(0).setHp(2);
        seat(0).getItems().addAll(List.of(ItemType.HANDCUFF, ItemType.HANDCUFF));
        item(0, ItemType.HANDCUFF, 1, null);
        rejected(ErrorCode.INVALID_TARGET, () -> item(0, ItemType.HANDCUFF, 1, null));
        rejected(ErrorCode.NOT_YOUR_TURN, () -> self(1));
        accuse(0, 1).run();
        advance();
        assertThat(seat(0).isAlive()).isFalse();
        assertThat(seat(1).isHandcuffed()).isFalse();
        assertThat(room.getCurrentTurnSeat()).isEqualTo(2);
        assertThat(lastEvent(ServerEvent.TURN_STARTED, TurnStartedPayload.class).skipped()).containsExactly(1);
        assertThat(nextDeadline).isEqualTo(now.plusSeconds(25));
        rejected(ErrorCode.FORBIDDEN, () -> accuse(0, 3).run());
        toast(2, 3);
        advance();
        toast(3, 2);
        advance();
        if (room.getState() == GameState.AUDIT_VOTE) advance();
        assertThat(room.getCurrentTurnSeat()).isEqualTo(1);
    }

    @Test
    void lastSafeCupKeepsTheExtraTurnAcrossRoundsAndHonoursTheItemCap() {
        moveCup(DrinkResult.SAFE, 0);
        room.getDrinks().subList(1, room.getDrinks().size()).clear();
        seat(0).getItems().addAll(Collections.nCopies(Seat.MAX_ITEMS, ItemType.PEEK));
        seat(1).setHp(0);
        seat(1).setAlive(false);
        self(0);
        assertThat(lastEvent(ServerEvent.ACTION_RESULT, ActionResultPayload.class).drawnItem()).isFalse();
        advance();
        assertThat(room.getState()).isEqualTo(GameState.ROUND_INTRO);
        assertThat(room.getRound()).isEqualTo(2);
        assertThat(seat(0).getItems()).hasSize(4);
        assertThat(seat(1).getItems()).isEmpty();
        assertThat(seat(2).getItems()).hasSizeBetween(1, 2);
        assertThat(snapshots.forScreen(room).drinks()).isEqualTo(new RoomSnapshot.Drinks(6, 6, 4, 2, false));
        advance();
        assertThat(room.getCurrentTurnSeat()).isZero();
        assertThat(lastEvent(ServerEvent.TURN_STARTED, TurnStartedPayload.class).extraTurn()).isTrue();
    }

    @ParameterizedTest
    @CsvSource({
            "DRINK_SELF, SAFE,   false, 0, true",
            "DRINK_SELF, SAFE,   true,  0, true",
            "DRINK_SELF, POISON, false, 1, false",
            "DRINK_SELF, POISON, true,  2, false",
            "TOAST_OTHER, SAFE,   false, 0, false",
            "TOAST_OTHER, SAFE,   true,  0, false",
            "TOAST_OTHER, POISON, false, 1, false",
            "TOAST_OTHER, POISON, true,  2, false"
    })
    void drinkResolvesDamageAndAwardsOnlySafeSelfDrinks(ActionType action, DrinkResult drink,
                                                        boolean doubled, int damage, boolean extra) {
        moveCup(drink, 0);
        if (doubled) {
            seat(0).getItems().add(ItemType.DOUBLE);
            item(0, ItemType.DOUBLE, null, null);
        }
        now = nextDeadline.minusMillis(1);
        int drinker = action == ActionType.DRINK_SELF ? 0 : 1;
        game.playerAction(room, player(0), new PlayerActionPayload(action, drinker == 0 ? null : drinker)).run();
        ActionResultPayload result = lastEvent(ServerEvent.ACTION_RESULT, ActionResultPayload.class);
        assertThat(result.drinkerSeat()).isEqualTo(drinker);
        assertThat(result.damage()).isEqualTo(damage);
        assertThat(result.hpAfter()).isEqualTo(3 - damage);
        assertThat(result.timeout()).isFalse();
        assertThat(result.extraTurn()).isEqualTo(extra);
        assertThat(result.drawnItem()).isEqualTo(extra);
        assertThat(seat(0).getItems()).hasSize(extra ? 1 : 0);
        advance();
        assertThat(room.getCurrentTurnSeat()).isEqualTo(extra ? 0 : 1);
    }

    @ParameterizedTest
    @CsvSource({"1, 2", "3, 3"})
    void correctAccusationOfLastOpponentHealsOnceAndEndsTheGame(int before, int after) {
        seat(3).setAlive(false);
        seat(3).setHp(0);
        seat(1).setHp(before);
        Runnable oldTurn = nextTask;
        accuse(1, 2).run();
        advance();
        var result = lastEvent(ServerEvent.ACCUSE_RESULT, AccuseResultPayload.class);
        assertThat(result.success()).isTrue();
        assertThat(seat(2).isAlive()).isFalse();
        assertThat(seat(1).getHp()).isEqualTo(after);
        assertThat(seat(1).getAccuseLeft()).isZero();
        assertThat(room.getState()).isEqualTo(GameState.GAME_OVER);
        var gameOver = lastEvent(ServerEvent.GAME_OVER, GameOverPayload.class);
        assertThat(gameOver.reason()).isEqualTo(EndReason.ALL_AI_ELIMINATED);
        assertThat(gameOver.highlights()).containsExactly(new GameOverPayload.Highlight(2, room.getRound(),
                "2号指认3号成功", "这一局止于指认，桌上这杯还没喝。", room.getDrinks().get(0).result()));
        oldTurn.run();
        assertThat(room.getDrinks()).hasSize(6);
        verify(broadcaster, never()).broadcast(same(room), eq(ServerEvent.ACTION_RESULT), any());
    }

    @Test
    void earlyFailedAccusationByLastAiRecordsItsOwnSeatAndTheUndrunkCup() {
        seat(2).setAlive(false);
        seat(2).setHp(0);
        seat(3).setHp(2);
        moveCup(DrinkResult.SAFE, 0);
        accuse(3, 0).run();
        advance();

        var outcome = lastEvent(ServerEvent.GAME_OVER, GameOverPayload.class);
        assertThat(outcome.highlights()).containsExactly(new GameOverPayload.Highlight(
                3, room.getRound(), "4号指认1号失败", "这一局止于指认，桌上这杯还没喝。", DrinkResult.SAFE));
        verify(broadcaster, never()).broadcast(same(room), eq(ServerEvent.ACTION_RESULT), any());
    }

    @Test
    void gameOverSelectsBluffsThenDramaFromSettledActionsAndUsesRealChat() {
        room.setCurrentTurnSeat(2);
        seat(1).setAlive(false);
        seat(1).setHp(0);
        seat(0).setHp(1);
        room.getDrinks().clear();
        room.getDrinks().addAll(Collections.nCopies(3, new Cup(DrinkResult.SAFE, false)));
        room.getDrinks().add(new Cup(DrinkResult.POISON, false));
        String[] thoughts = {"先试一杯", "希望他们看走眼", "继续自饮", "这份毒酒是留给你的"};
        int[] scores = {10, 8, 4, 10};
        for (int i = 0; i < thoughts.length; i++) {
            room.prepareHighlight(2, thoughts[i], i == 1 || i == 3, scores[i]);
            if (i == 3) {
                game.chat(room, player(2), new ChatMessagePayload("DARE_DRINK", 0)).run();
                toast(2, 0);
            } else {
                self(2);
            }
            room.clearPendingHighlight();
            advance();
            if (room.getState() == GameState.AUDIT_VOTE) advance();
        }

        var ranked = lastEvent(ServerEvent.GAME_OVER, GameOverPayload.class).highlights();
        assertThat(ranked).extracting(GameOverPayload.Highlight::innerThought)
                .containsExactly(thoughts[3], thoughts[1], thoughts[0]);
        assertThat(ranked.get(0)).isEqualTo(new GameOverPayload.Highlight(
                2, room.getRound(), "别怂，你喝啊？", thoughts[3], DrinkResult.POISON));
        assertThat(ranked.get(1).publicChat()).isEqualTo("3号自饮");
        assertThat(ranked.get(1).truth()).isEqualTo(DrinkResult.SAFE);
    }

    @Test
    void unattendedTableReachesGameOverOnForcedDrinksAlone() {
        // 全桌无人操作时，每喝完一轮至少扣两点血，总血量有界。
        for (int drinks = 0; drinks < 36 && room.getState() != GameState.GAME_OVER; drinks++) {
            assertThat(room.getState()).isEqualTo(GameState.PLAYER_TURN);
            int actor = room.getCurrentTurnSeat();
            assertThat(seat(actor).isAlive()).isTrue();
            advance();
            var result = lastEvent(ServerEvent.ACTION_RESULT, ActionResultPayload.class);
            assertThat(result.timeout()).isTrue();
            assertThat(result.drinkerSeat()).isEqualTo(actor);
            assertThat(room.getSeats()).allMatch(seat -> seat.getItems().size() <= Seat.MAX_ITEMS
                    && seat.getHp() >= 0 && seat.isAlive() == (seat.getHp() > 0));
            advance();
            if (room.getState() == GameState.AUDIT_VOTE) advance();
            if (room.getState() == GameState.ROUND_INTRO) {
                advance();
            }
        }
        assertThat(room.getState()).isEqualTo(GameState.GAME_OVER);
        var winner = lastEvent(ServerEvent.GAME_OVER, GameOverPayload.class).winner();
        assertThat(room.getSeats().stream().filter(Seat::isAlive).map(Seat::getCamp).toList())
                .isNotEmpty().containsOnly(winner);
    }

    @ParameterizedTest
    @EnumSource(EndReason.class)
    void lastCupResolvesVictoryBeforeDealingANewRound(EndReason reason) {
        boolean humansWin = reason != EndReason.ALL_HUMAN_ELIMINATED;
        int actor = humansWin ? 0 : 2;
        int target = humansWin ? 2 : 0;
        seat(humansWin ? 3 : 1).setAlive(false);
        seat(humansWin ? 3 : 1).setHp(0);
        if (reason == EndReason.LAST_HUMAN_STANDING) {
            seat(1).setAlive(false);
            seat(1).setHp(0);
        }
        room.setCurrentTurnSeat(actor);
        seat(target).setHp(1);
        moveCup(DrinkResult.POISON, 0);
        room.getDrinks().subList(1, room.getDrinks().size()).clear();
        toast(actor, target);
        advance();
        GameOverPayload outcome = lastEvent(ServerEvent.GAME_OVER, GameOverPayload.class);
        assertThat(outcome.reason()).isEqualTo(reason);
        assertThat(outcome.winner()).isEqualTo(humansWin ? Camp.HUMAN : Camp.AI);
        assertThat(outcome.highlights()).singleElement().satisfies(highlight -> {
            assertThat(highlight.publicChat()).isEqualTo((actor + 1) + "号向" + (target + 1) + "号敬酒");
            assertThat(highlight.innerThought()).isNotBlank();
            assertThat(highlight.truth()).isEqualTo(DrinkResult.POISON);
        });
        assertThat(room.getState()).isEqualTo(GameState.GAME_OVER);
        assertThat(room.getCurrentTurnSeat()).isNull();
        assertThat(room.getDeadline()).isNull();
        assertThat(room.getRound()).isOne();
        assertThat(room.getSeats()).allMatch(seat -> seat.getRevealed() == seat.getCamp());
        rejected(ErrorCode.INVALID_STATE, () -> self(actor));
    }
}
