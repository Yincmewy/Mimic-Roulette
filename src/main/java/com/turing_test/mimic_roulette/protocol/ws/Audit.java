package com.turing_test.mimic_roulette.protocol.ws;

import com.turing_test.mimic_roulette.protocol.ws.server.ActionResultPayload;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;

import java.util.List;

public final class Audit {
    private Audit() {}

    public enum Choice { TRUST, DOUBT }
    public record Vote(@Positive int auditId, @NotNull Choice choice) {}
    public record Started(int auditId, int round, long deadline, ActionResultPayload topic) {}
    public record Result(int auditId, int round, ActionResultPayload topic, List<String> votes,
                         List<Integer> checkedSeats, int aiCount) {}
    public record Caption(int auditId, String text) {}
}
