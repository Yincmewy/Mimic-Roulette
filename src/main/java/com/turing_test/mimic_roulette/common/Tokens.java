package com.turing_test.mimic_roulette.common;

import java.security.SecureRandom;
import java.util.HexFormat;

/**
 * 房间号与令牌生成
 */
public final class Tokens {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final HexFormat HEX = HexFormat.of();

    private Tokens() {
    }

    /** 4 位数字房间号，便于口播 */
    public static String roomId() {
        return String.format("%04d", RANDOM.nextInt(10_000));
    }

    public static String playerToken() {
        return "p_" + randomHex(16);
    }

    public static String screenKey() {
        return "s_" + randomHex(16);
    }

    private static String randomHex(int bytes) {
        byte[] buf = new byte[bytes];
        RANDOM.nextBytes(buf);
        return HEX.formatHex(buf);
    }
}
