package com.example.buddywars.websocket;

import java.util.List;
import org.junit.jupiter.api.Test;
import static com.example.buddywars.websocket.FinalPhaseTest.*;
import static org.junit.jupiter.api.Assertions.*;

class TurnClockTest {
    @Test void deadlineAtAnyPhaseUsesTheNormalEndAndDrawsOnlyOnce() {
        for (int phase=0;phase<4;phase++) {
            var g=game(deck(),deck());
            g.startClock(8000);
            for (int n=0;n<phase;n++) {
                assertFalse(g.tick(9000+n));
                step(g,true);
            }
            assertFalse(g.tick(307999));
            assertEquals(1,g.remaining(307999));
            assertTrue(g.tick(308000));
            assertEquals("B",g.view(false).active());
            assertTrue(g.view(false).canCharge());
            assertEquals(43,g.view(false).self().deckCount());
            assertEquals(300000,g.remaining(308000));
            assertFalse(g.tick(308000));
            assertTrue(g.tick(608000));
            assertEquals(2,g.view(true).turn());
            assertEquals("A",g.view(true).active());
            assertNull(g.view(true).winner());
        }
    }
    @Test void pauseInsideCounterRestoresBothIndependentTimers() {
        var g=game(deck(),deck("BT01/0088"));
        g.startClock(0);
        step(g,true);call(g,true,0,false);step(g,true);
        assertEquals("",g.fight(true,"ATTACK",List.of("left"),"player",100000));
        assertFalse(g.running());
        g.pause(112000);
        assertEquals(200000,g.remaining(180000));
        assertEquals(18000,g.view(false,180000).decision().remainingMs());
        g.resume(180000);
        assertFalse(g.tick(197999));
        assertTrue(g.tick(198000));
        assertTrue(g.running());
        assertTrue(g.view(false).self().life()<10);
        assertNull(g.view(true).decision());
        assertFalse(g.tick(397999));
        assertTrue(g.tick(398000));
        assertEquals("B",g.view(true).active());
    }
    @Test void forfeitDuringDecisionLocksBothSeats() {
        var g=game(deck(),deck("BT01/0030"));
        g.startClock(0);
        step(g,true);call(g,true,0,false);
        assertNotNull(g.view(false).decision());
        assertTrue(g.forfeit(false,false,200));
        assertNull(g.view(false).decision());
        assertFalse(g.running());
        assertFalse(g.forfeit(true,true,201));
        assertFalse(g.respond(false,0,202).isEmpty());
        assertFalse(g.tick(500000));
        assertEquals("A",g.view(false).winner());
        assertEquals("SURRENDER",g.endReason());
    }
    @Test void unfinishedAttackDoesNotCarryIntoNextTurn(){
        var g=game(deck("BT01/0104","TD02/0015"),deck());
        g.startClock(0);
        step(g,true);
        assertEquals("",g.play(true,"EQUIP",0,new MainPhase.Choice(0,false,-1,List.of())));
        step(g,true);step(g,true);
        assertEquals("",g.special(true,"FINISH",0,""));
        assertNotNull(g.view(true).self().finish());
        assertTrue(g.tick(300000));
        assertNull(g.view(true).self().finish());
        assertEquals(0,g.view(true).self().gauge());
        assertEquals(10,g.view(false).self().life());
        assertEquals("B",g.view(true).active());
    }
    @Test void timeoutDeclinesUnselectedSoulAndCleansUp(){
        var g=game(deck("BT01/0025","BT01/0067","BT01/0046","BT01/0046","BT01/0046","BT01/0046","BT01/0003"),
                deck("BT01/0046","BT01/0046","BT01/0046"));
        step(g,true);
        assertEquals("",g.special(true,"SET",0,""));
        for(int i=0;i<2;i++){
            pass(g,true);step(g,false);
            if(i==0)for(int j=0;j<3;j++)
                assertEquals("",g.play(false,"CALL",0,new MainPhase.Choice(j,false,-1,List.of())));
            step(g,false);
            assertEquals("",g.fight(false,"ATTACK",i==0?List.of("left","center","right"):List.of("left"),"player",1));
            pass(g,false);step(g,true);
        }
        g.startClock(10);
        assertEquals("",g.special(true,"ACTIVATE_SET",0,""));
        int before=g.view(true).self().drop().size();
        assertTrue(g.tick(300010));
        var view=g.view(true);
        assertEquals(-1,view.self().revealing());
        assertEquals(before+4,view.self().drop().size());
        assertTrue(view.self().monsters().isEmpty());
        assertTrue(view.self().sets().isEmpty());
        assertEquals("B",view.active());
    }
}
