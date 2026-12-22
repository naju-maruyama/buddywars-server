package com.example.buddywars.websocket;

import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class MatchWriterTest {
    @Test void retryReusesTheOriginalResultAndId() throws Exception {
        var store=mock(MatchStore.class);
        var a=new MatchStore.Participant("a",true,"A","buddy1",0);
        var b=new MatchStore.Participant("b",true,"B","buddy2",5);
        var outcome=new MatchStore.Outcome(UUID.randomUUID(),Instant.now(),a,b,true,false,3,"LIFE");
        var job=new MatchWriter.Job(outcome);
        var retried=new CountDownLatch(1);
        doThrow(new IllegalStateException("temporary")).doAnswer(call->{
            retried.countDown();
            return null;
        }).when(store).save(same(outcome));
        var writer=new MatchWriter(store);
        try {
            writer.submit(job);
            assertTrue(retried.await(5,TimeUnit.SECONDS));
        } finally {
            writer.stop();
        }
        assertEquals(MatchWriter.Status.SAVED,job.status);
        verify(store,times(2)).save(same(outcome));
    }
}
