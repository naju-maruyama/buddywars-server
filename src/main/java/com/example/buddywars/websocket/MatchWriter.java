package com.example.buddywars.websocket;

import jakarta.annotation.PreDestroy;
import java.util.concurrent.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/** 対戦ロックの外で永続化。再戦や退出に左右されない確定時のデータだけを受け取る。 */
@Component
public class MatchWriter {
    enum Status { SAVING, SAVED, RETRY, FAILED }
    static final class Job {
        final MatchStore.Outcome result;
        volatile Status status=Status.SAVING;
        Job(MatchStore.Outcome result){ this.result=result; }
    }
    private static final Logger log=LoggerFactory.getLogger(MatchWriter.class);
    private final MatchStore store;
    private final ScheduledThreadPoolExecutor worker=new ScheduledThreadPoolExecutor(1,task->{
        Thread thread=new Thread(task,"online-results");
        thread.setDaemon(true);
        return thread;
    });
    public MatchWriter(MatchStore store){this.store=store;}

    void submit(Job job) {
        if (worker.getQueue().size()>=2048) {
            job.status=Status.FAILED;
            log.error("戦績の保存待ちが上限に達しました。試合 {}",job.result.id());
            return;
        }
        schedule(job,0,0);
    }
    private void schedule(Job job,int attempt,int delay) {
        try {
            worker.schedule(()->write(job,attempt),delay,TimeUnit.SECONDS);
        } catch(RejectedExecutionException stopped) {
            job.status=Status.FAILED;
            log.error("サーバー終了に伴い戦績を保存できませんでした。試合 {}",job.result.id());
        }
    }
    private void write(Job job,int attempt){
        try {
            store.save(job.result);
            job.status=Status.SAVED;
        } catch(RuntimeException failure) {
            if(attempt>=12 || worker.isShutdown()){
                job.status=Status.FAILED;
                log.error("戦績保存失敗。試合 {} / {}",job.result.id(),failure.getClass().getSimpleName());
                return;
            }
            if(attempt==0)log.warn("戦績保存を再試行します。002_online_matches.sql とDB接続を確認してください。試合 {} / {}",
                job.result.id(),failure.getClass().getSimpleName());
            job.status=Status.RETRY;
            schedule(job,attempt+1,Math.min(30,1<<attempt));
        }
    }
    @PreDestroy
    void stop(){
        worker.shutdown();
        try {
            if(!worker.awaitTermination(6,TimeUnit.SECONDS)) {
                log.warn("戦績の保存が完了していないため、DB接続を確認してください。");
                worker.shutdownNow();
            }
        } catch(InterruptedException e) {
            worker.shutdownNow();
            Thread.currentThread().interrupt();
        }
    }
}
