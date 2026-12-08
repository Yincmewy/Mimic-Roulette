package com.turing_test.mimic_roulette.model;

/**
 * 连接身份。不存 seatId：开局会重排座位，需要时通过 token 实时查找 Seat
 *
 * @param token 玩家为 playerToken，大屏为 screenKey
 */
public record ClientIdentity(String roomId, ClientRole role, String token) {

    public boolean isScreen() {
        return role == ClientRole.SCREEN;
    }
}
