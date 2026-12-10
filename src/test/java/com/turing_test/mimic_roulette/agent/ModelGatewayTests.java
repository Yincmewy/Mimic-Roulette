package com.turing_test.mimic_roulette.agent;

import com.sun.net.httpserver.HttpServer;
import com.turing_test.mimic_roulette.config.ModelProperties;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

class ModelGatewayTests {
    private final JsonMapper json = JsonMapper.builder().build();
    private final AtomicReference<JsonNode> request = new AtomicReference<>();
    private HttpServer server;
    private ModelGateway models;

    @BeforeEach void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.start();
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        models = new ModelGateway(json, new ModelProperties(
                new ModelProperties.Provider(base, "decision-model", "test-decision"),
                new ModelProperties.Provider(base, "deepseek-ai/DeepSeek-V4.1-Flash", "test-narrator")));
    }

    @AfterEach void stop() { server.stop(0); }

    private void respond(String path, String data) {
        server.createContext(path, exchange -> {
            request.set(json.readTree(exchange.getRequestBody().readAllBytes()));
            byte[] bytes = data.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            try (var out = exchange.getResponseBody()) { out.write(bytes); }
        });
    }

    private String vote() throws Exception {
        return models.decide(Map.of("self",0), "投票", Map.of("TRUST","信","DOUBT","疑"), "TRUST").get(5, TimeUnit.SECONDS);
    }

    @Test void acceptsOnlyLabelsFromTheCurrentSystemOneQuestion() throws Exception {
        respond("/systemone", "{\"answers\":{\"move\":{\"type\":\"choice\",\"choice\":\"DOUBT\"}}}");
        assertThat(vote()).isEqualTo("DOUBT");
        assertThat(request.get().at("/questions/move/criteria/TRUST").asString()).isEqualTo("信");
        server.removeContext("/systemone");
        respond("/systemone", "{\"answers\":{\"move\":{\"type\":\"choice\",\"choice\":\"unexpected\"}}}");
        assertThat(vote()).isEqualTo("TRUST");
    }

    @Test void timeoutReturnsTheLocalChoice() throws Exception {
        server.createContext("/systemone", exchange -> {}); // connection stays open until the client deadline
        assertThat(vote()).isEqualTo("TRUST");
    }

    @Test void narratorReadsOnlyThePublicLine() {
        String text = "{\"choices\":[{\"message\":{\"content\":\"{\\\"line\\\":\\\"杯底见。\\\"}\"}}]}";
        respond("/chat/completions", text);
        assertThat(models.narrate("旁白", Map.of("seatId",0), "备用").join()).isEqualTo("杯底见。");
        server.removeContext("/chat/completions");
        respond("/chat/completions", "{}");
        assertThat(models.narrate("旁白", Map.of("seatId",0), "备用").join()).isEqualTo("备用");
    }
}
