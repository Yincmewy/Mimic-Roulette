package com.turing_test.mimic_roulette.protocol.enums;

public enum ChatPhrase {
    DARE_DRINK("别怂，你喝啊？"),
    TRUST_YOU("信你一次"),
    DOUBT_IT("演都不演了"),
    WAIT_AND_SEE("我倒要看看你这么个事"),
    YOUR_CALL("爱信不信"),
    SAW_THE_CUP("刚看过了这杯"),
    ASK_PEEK("偷看完了，敢自己喝吗？"),
    REMEMBER_TOAST("我记住你了，等着"),
    LUCKY_TOAST("纯果汁");

    public final String content;

    ChatPhrase(String content) {
        this.content = content;
    }
}
