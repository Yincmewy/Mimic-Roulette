package com.turing_test.mimic_roulette.agent;

import com.turing_test.mimic_roulette.client.ClientRegistry;
import com.turing_test.mimic_roulette.common.BizException;
import com.turing_test.mimic_roulette.common.Tokens;
import com.turing_test.mimic_roulette.model.ClientIdentity;
import com.turing_test.mimic_roulette.model.ClientRole;
import com.turing_test.mimic_roulette.model.Room;
import com.turing_test.mimic_roulette.model.Seat;
import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.ws.ClientMessage;
import com.turing_test.mimic_roulette.ws.router.EventRouter;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.annotation.Lazy;
import org.springframework.stereotype.Service;
import tools.jackson.databind.json.JsonMapper;

/**
 * AI 拟态客的创建与动作出口
 */
@Slf4j
@Service
public class AgentManager {

    private final ClientRegistry clientRegistry;
    private final EventRouter eventRouter;
    private final JsonMapper jsonMapper;

    // EventRouter -> GameService -> AgentManager -> EventRouter 存在循环依赖，此处延迟注入
    public AgentManager(ClientRegistry clientRegistry, @Lazy EventRouter eventRouter, JsonMapper jsonMapper) {
        this.clientRegistry = clientRegistry;
        this.eventRouter = eventRouter;
        this.jsonMapper = jsonMapper;
    }

    /** 创建一个 AI 拟态客并入座 */
    public Seat spawn(Room room) {
        // TODO 从昵称池随机抽取且不与真人重复；当前占位昵称会暴露身份，上线前必须替换
        String nickname = "拟态客" + room.getSeats().size();
        Seat seat = new Seat(room.getSeats().size(), Tokens.playerToken(), nickname, Camp.AI);
        room.getSeats().add(seat);
        ClientIdentity identity = new ClientIdentity(room.getRoomId(), ClientRole.PLAYER, seat.getToken());
        clientRegistry.register(new AgentClient(identity, this));
        return seat;
    }

    /** AI 发起动作：与真人走同一套路由与校验 */
    public void dispatch(AgentClient agent, String event, Object payload) {
        ClientMessage message = new ClientMessage(event, null, jsonMapper.valueToTree(payload));
        try {
            eventRouter.dispatch(agent.identity(), message);
        } catch (BizException e) {
            log.warn("AI 动作被拒 room={} event={} code={}", agent.identity().roomId(), event, e.getCode());
            // TODO 降级为兜底策略
        }
    }
}
