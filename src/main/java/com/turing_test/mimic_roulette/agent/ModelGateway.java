package com.turing_test.mimic_roulette.agent;

import com.turing_test.mimic_roulette.config.ModelProperties;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

@Component
@Slf4j
public class ModelGateway {
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
    private final JsonMapper json;
    private final ModelProperties models;

    public ModelGateway(JsonMapper json, ModelProperties models) {
        this.json = json;
        this.models = models;
    }

    public CompletableFuture<String> decide(Object state, String task, Map<String, String> options, String fallback) {
        var provider = models.decision();
        if (!provider.configured() || options.size() < 2) return CompletableFuture.completedFuture(fallback);
        var question = Map.of("type", "choice", "instructions", task, "criteria", options);
        var body = Map.of("model", provider.model(), "state", state, "questions", Map.of("move", question));
        return post(provider, "/systemone", body).thenApply(result -> {
            var answer = result.at("/answers/move");
            if (!"choice".equals(answer.path("type").asString("")) || !answer.path("choice").isString()) return fallback;
            String label = answer.path("choice").asString();
            if (!options.containsKey(label)) return fallback;
            log.debug("决策模型返回候选 model={} inputTokens={}", provider.model(), result.at("/usage/input_tokens").asInt());
            return label;
        }).exceptionally(error -> fallback);
    }

    public CompletableFuture<String> narrate(String direction, Object publicEvent, String fallback) {
        var provider = models.narrator();
        if (!provider.configured()) return CompletableFuture.completedFuture(fallback);
        var messages = List.of(Map.of("role", "system", "content", direction
                        + " 只返回 JSON 对象 {\"line\":\"一句中文台词\"}。限20字。只描写已发生的游戏事件，座位显示从1号开始，输入 seatId 从0开始。"),
                Map.of("role", "user", "content", json.writeValueAsString(publicEvent)));
        var body = Map.of("model", provider.model(), "messages", messages, "response_format", Map.of("type", "json_object"),
                "enable_thinking", false, "max_tokens", 96);
        return post(provider, "/chat/completions", body).thenApply(result -> {
            var content = json.readTree(result.at("/choices/0/message/content").asString(""));
            if (!content.isObject() || content.size() != 1 || !content.path("line").isString()) return fallback;
            String line = content.path("line").asString("").strip();
            if (line.isEmpty() || line.codePointCount(0, line.length()) > 20
                    || line.codePoints().anyMatch(Character::isISOControl)) return fallback;
            log.debug("酒馆台词已生成 model={}", provider.model());
            return line;
        }).exceptionally(error -> fallback);
    }

    private CompletableFuture<JsonNode> post(ModelProperties.Provider provider, String path, Object body) {
        try {
            var uri = URI.create(provider.baseUrl().replaceAll("/+$", "") + path);
            var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(3))
                    .header("Authorization", "Bearer " + provider.apiKey()).header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body))).build();
            return http.sendAsync(request, HttpResponse.BodyHandlers.ofString()).orTimeout(3, TimeUnit.SECONDS)
                    .thenApply(response -> {
                        if (response.statusCode() != 200) {
                            log.warn("模型请求失败 model={} status={}", provider.model(), response.statusCode());
                            throw new IllegalStateException("model unavailable");
                        }
                        return json.readTree(response.body());
                    });
        } catch (RuntimeException e) {
            return CompletableFuture.failedFuture(e);
        }
    }
}
