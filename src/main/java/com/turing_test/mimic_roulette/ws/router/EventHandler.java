package com.turing_test.mimic_roulette.ws.router;

import com.turing_test.mimic_roulette.model.ClientIdentity;
import com.turing_test.mimic_roulette.model.Room;

/**
 * 单个事件的处理函数，校验失败抛 BizException
 */
@FunctionalInterface
public interface EventHandler<T> {

    Runnable prepare(Room room, ClientIdentity who, T payload);
}
