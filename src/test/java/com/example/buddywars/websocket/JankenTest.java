package com.example.buddywars.websocket;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.security.SecureRandom;
import org.junit.jupiter.api.Test;
import static com.example.buddywars.websocket.FinalPhaseTest.*;
import static org.junit.jupiter.api.Assertions.*;

/** Spells saved through the Studio 6.1 editor. The production catalog stays unchanged. */
class JankenTest {
    private final ArrayNode samples;
    JankenTest() throws IOException {
        try (var input=getClass().getResourceAsStream("/studio61.json")) {
            samples=(ArrayNode)new ObjectMapper().readTree(input);
        }
    }
    private ObjectNode action(int n) { return (ObjectNode)samples.get(n-1).at("/effects/0/steps/0"); }
    private Opening start(int n) {
        var cards=(ArrayNode)MainPhase.readCatalog();
        cards.addAll(samples);
        var g=new Opening(deck("V61/000"+n,"OR01/0003"),deck(),new SecureRandom(){
            @Override public boolean nextBoolean(){return true;}
            @Override public int nextInt(int bound){return bound-1;}
        },new MainPhase(cards));
        step(g,true);
        assertEquals("",g.cast(true,0,ReactionsTest.NONE));
        assertTrue(g.view(true).decision().duel());
        assertEquals(1,g.view(true).self().gauge());
        return g;
    }
    private long now=10;
    private void hands(Opening g,int other){
        var hidden=g.view(false,now);
        assertEquals("",g.respond(true,0,now));
        assertEquals(hidden,g.view(false,now));
        assertFalse(g.respond(true,2,now).isEmpty());
        assertEquals("",g.respond(false,other,++now));
        now++;
    }
    @Test void streak() {
        var g=start(1);
        hands(g,1);
        assertEquals(9,g.view(false).self().life());
        hands(g,0);
        assertEquals(3,g.view(true).decision().round());
        hands(g,1);
        assertTrue(g.view(true).decision().message().contains("2連勝"));
        hands(g,2);
        assertNull(g.view(true).decision());
        assertEquals(8,g.view(false).self().life());
    }
    @Test void lethalWinStopsLoop() {
        var g=start(1);
        for(int i=0;i<10;i++)hands(g,1);
        assertEquals("A",g.view(true).winner());
        assertNull(g.view(true).decision());
    }
    @Test void healOnce() {
        var g=start(2);
        hands(g,0);
        hands(g,1);
        assertEquals(13,g.view(true).self().life());
        assertNull(g.view(true).decision());
        assertFalse(g.respond(true,1,now).isEmpty());
    }
    @Test void freeCallStillRequiresAChoice() {
        var g=start(3);
        hands(g,1);
        assertTrue(g.view(true).decision().mine());
        assertFalse(g.view(false).decision().mine());
        assertEquals("",g.respond(true,0,now++));
        if(g.view(true).decision()!=null)assertEquals("",g.respond(true,0,now++));
        assertEquals("OR01/0003",g.view(true).self().monsters().get("left").card().id());
        assertEquals(1,g.view(true).self().gauge());
        assertEquals(4,g.view(true).hand().size());
        assertNull(g.view(true).decision());
    }
    @Test void threeDistinctBranches(){
        var g=start(4);
        hands(g,0);
        assertEquals(6,g.view(true).hand().size());
        hands(g,2);
        assertEquals(2,g.view(true).self().gauge());
        hands(g,1);
        assertEquals(11,g.view(true).self().life());
        assertEquals(9,g.view(false).self().life());
        assertNull(g.view(true).decision());
    }
    @Test void endOnDraw(){
        action(1).put("tie","END");
        var g=start(1);hands(g,0);
        assertNull(g.view(true).decision());
        assertEquals(10,g.view(false).self().life());
    }
    @Test void timedOut(){
        action(2).put("seconds",5);
        var g=start(2);
        assertEquals("",g.respond(true,2,5));
        assertFalse(g.tick(4999));
        assertTrue(g.tick(5000));
        assertEquals(13,g.view(true).self().life());
        var h=start(2);
        assertTrue(h.tick(5000));
        assertNull(h.view(true).decision());
        assertEquals(10,h.view(true).self().life());
    }
    @Test void rejectInvalidOrRecursiveRules(){
        samples.forEach(c->assertTrue(ToolEffects.supported(c.at("/effects/0"))));
        action(1).put("seconds",4);
        action(2).put("seconds",31);
        ((ObjectNode)action(3).at("/win/0")).put("type","RPS");
        action(4).put("rounds",21);
        samples.forEach(c->assertFalse(ToolEffects.supported(c.at("/effects/0"))));
    }
}
