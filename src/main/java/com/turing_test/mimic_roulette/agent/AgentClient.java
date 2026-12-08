package com.turing_test.mimic_roulette.agent;

import com.turing_test.mimic_roulette.client.GameClient;
import com.turing_test.mimic_roulette.model.ClientIdentity;
import com.turing_test.mimic_roulette.protocol.ws.ServerMessage;
import lombok.RequiredArgsConstructor;

/**
 * AI 拟态客：进程内虚拟客户端，收到的报文与真人玩家视角完全一致
 */
@RequiredArgsConstructor
public class AgentClient implements GameClient {

    private final ClientIdentity identity;
    private final AgentManager agentManager;
    // TODO Agent 记忆：历史窥视结果、谁敬过自己毒酒、最近聊天

    @Override
    public ClientIdentity identity() {
        return identity;
    }

    @Override
    public void deliver(ServerMessage<?> message) {
        // TODO 按事件更新记忆；轮到自己（turn_started）或被点名时异步调用 LLM 决策，3s 超时走概率兜底
        //      决策结果通过 agentManager.dispatch(this, event, payload) 发出，与真人走同一套校验
        //      注意：此方法在广播线程中调用，不得阻塞
    }
}
