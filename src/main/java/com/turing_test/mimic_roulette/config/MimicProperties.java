package com.turing_test.mimic_roulette.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.List;

/**
 * application.yaml 中 mimic.* 配置
 */
@ConfigurationProperties("mimic")
public record MimicProperties(String joinBaseUrl, List<String> allowedOrigins) {
}
