package com.turing_test.mimic_roulette.agent;

import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ForkJoinPool;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** Keep independent capacity for the bridge and the Java fallback during a slow upstream. */
final class ModelHttp {
    private final HttpClient http;
    private final Semaphore available;

    ModelHttp(Duration connectTimeout, int maxRequests) {
        http = HttpClient.newBuilder().connectTimeout(connectTimeout)
                .executor(ForkJoinPool.commonPool()).build();
        available = new Semaphore(maxRequests);
    }

    CompletableFuture<HttpResponse<String>> send(HttpRequest request) {
        long budget = request.timeout().orElseThrow().toNanos();
        if (!available.tryAcquire()) {
            return CompletableFuture.failedFuture(new RejectedExecutionException("model capacity reached"));
        }
        try {
            var exchange = http.sendAsync(request, HttpResponse.BodyHandlers.ofString());
            // A peer may send headers then stall the body. Cancel the actual exchange,
            // not just the timed copy that completes the caller's fallback.
            return exchange.copy().orTimeout(budget, TimeUnit.NANOSECONDS).whenComplete((reply, error) -> {
                if (error instanceof TimeoutException) exchange.cancel(true);
                available.release();
            });
        } catch (RuntimeException error) {
            available.release();
            return CompletableFuture.failedFuture(error);
        }
    }
}
