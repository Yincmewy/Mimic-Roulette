package com.turing_test.mimic_roulette.model;

import com.turing_test.mimic_roulette.protocol.enums.DrinkResult;

/** 调包时，酒和施加在杯上的加倍效果一起换位。 */
public record Cup(DrinkResult result, boolean doubled) {
}
