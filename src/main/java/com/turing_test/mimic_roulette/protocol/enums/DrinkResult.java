package com.turing_test.mimic_roulette.protocol.enums;

import com.fasterxml.jackson.annotation.JsonProperty;

public enum DrinkResult {
    @JsonProperty("safe") SAFE,
    @JsonProperty("poison") POISON
}
