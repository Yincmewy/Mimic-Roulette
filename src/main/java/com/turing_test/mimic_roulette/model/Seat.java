package com.turing_test.mimic_roulette.model;

import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.enums.ItemType;
import com.turing_test.mimic_roulette.protocol.ws.server.RoomSnapshot.Knowledge;
import lombok.Getter;
import lombok.Setter;

import java.util.ArrayList;
import java.util.List;

@Getter
@Setter
public class Seat {

    public static final int MAX_HP = 3;
    public static final int MAX_ITEMS = 4;

    private final String token;
    private final String nickname;
    private final Camp camp;

    private int seatId;
    private int hp = MAX_HP;
    private boolean alive = true;
    private List<ItemType> items = new ArrayList<>();
    private int accuseLeft = 1;
    private boolean handcuffed;
    private boolean connected;
    private Camp revealed;
    private final List<Knowledge> knowledge = new ArrayList<>();
    private final DeadlineTimer lobbyExpiry = new DeadlineTimer();
    private long lastChatAt;

    public Seat(int seatId, String token, String nickname, Camp camp) {
        this.seatId = seatId;
        this.token = token;
        this.nickname = nickname;
        this.camp = camp;
    }
}
