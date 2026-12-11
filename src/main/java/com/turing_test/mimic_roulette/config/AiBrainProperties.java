package com.turing_test.mimic_roulette.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("mimic.ai-brain")
public record AiBrainProperties(boolean enabled, String baseUrl, boolean demoMode, int timeoutMs) {}
