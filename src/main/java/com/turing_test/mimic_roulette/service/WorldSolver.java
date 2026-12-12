package com.turing_test.mimic_roulette.service;

import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.ws.Audit;

import java.util.*;

/** 每个四位掩码是一种完整身份分配。输入仅含公开事实。 */
public final class WorldSolver {
    private final List<Integer> worlds = new ArrayList<>();

    public WorldSolver(int aiSeats, Map<Integer, Camp> revealed, List<Audit.Result> history) {
        for (int mask = 0; mask < 16; mask++) {
            final int world = mask;
            if (Integer.bitCount(world) == aiSeats
                    && revealed.entrySet().stream().allMatch(e -> ai(world, e.getKey()) == (e.getValue() == Camp.AI))
                    && history.stream().allMatch(h -> count(world, h.checkedSeats()) == h.aiCount())) {
                worlds.add(world);
            }
        }
        if (worlds.isEmpty()) throw new IllegalArgumentException("公开线索互相矛盾");
    }

    public record Belief(List<Integer> confirmedAi, List<Integer> confirmedHuman, List<Integer> exposedTo) {}

    public Belief perspective(int self, Camp role) {
        boolean ownAi = role == Camp.AI;
        var mine = worlds.stream().filter(w -> ai(w, self) == ownAi).toList();
        if (mine.isEmpty()) throw new IllegalArgumentException("自身身份与线索矛盾");
        List<Integer> agents = new ArrayList<>(), humans = new ArrayList<>(), exposed = new ArrayList<>();
        for (int id = 0; id < 4; id++) {
            final int seat = id;
            if (mine.stream().allMatch(w -> ai(w, seat))) agents.add(seat);
            if (mine.stream().noneMatch(w -> ai(w, seat))) humans.add(seat);
            if (seat != self && mine.stream().allMatch(w -> worlds.stream()
                    .filter(other -> ai(other, seat) == ai(w, seat))
                    .allMatch(other -> ai(other, self) == ownAi))) exposed.add(seat);
        }
        return new Belief(List.copyOf(agents), List.copyOf(humans), List.copyOf(exposed));
    }

    public boolean solvedForEveryone() {
        return worlds.size() == 1 || worlds.size() == 2 && (worlds.get(0) ^ worlds.get(1)) == 15;
    }

    /** 只考虑“一人一 AI”这种线索。它必须增加信息，同时为全桌保留至少两种解释。 */
    List<List<Integer>> auditPairs() {
        var pairs = new ArrayList<List<Integer>>();
        for (int a = 0; a < 4; a++) {
            for (int b = a + 1; b < 4; b++) {
                var pair = List.of(a, b);
                long remaining = worlds.stream().filter(w -> count(w, pair) == 1).count();
                if (remaining >= 2 && remaining < worlds.size()) pairs.add(pair);
            }
        }
        return pairs;
    }

    private static boolean ai(int world, int seat) {
        return (world & (1 << seat)) != 0;
    }

    private static int count(int world, List<Integer> pair) {
        return (ai(world, pair.get(0)) ? 1 : 0) + (ai(world, pair.get(1)) ? 1 : 0);
    }
}
