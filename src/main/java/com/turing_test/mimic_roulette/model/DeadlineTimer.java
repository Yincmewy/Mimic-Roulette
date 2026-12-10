package com.turing_test.mimic_roulette.model;

import org.springframework.scheduling.TaskScheduler;

import java.time.Instant;
import java.util.concurrent.ScheduledFuture;

/** 调用方在同一把锁下设置和取消。已开始等待锁的旧回调也必须失效。 */
public final class DeadlineTimer {
    private ScheduledFuture<?> future;
    private long generation;

    public void arm(TaskScheduler scheduler, Object lock, Instant deadline, Runnable action) {
        cancel();
        long expected = generation;
        future = scheduler.schedule(() -> {
            synchronized (lock) {
                if (generation == expected) {
                    future = null;
                    action.run();
                }
            }
        }, deadline);
    }

    public void cancel() {
        generation++;
        if (future != null) {
            future.cancel(false);
            future = null;
        }
    }
}
