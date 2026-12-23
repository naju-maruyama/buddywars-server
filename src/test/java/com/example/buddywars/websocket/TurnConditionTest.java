package com.example.buddywars.websocket;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.security.SecureRandom;
import java.util.*;
import org.junit.jupiter.api.Test;
import static com.example.buddywars.websocket.FinalPhaseTest.*;
import static org.junit.jupiter.api.Assertions.*;

class TurnConditionTest {
    private final ArrayNode catalog=(ArrayNode)MainPhase.readCatalog();

    private ObjectNode sample(String template,String id) {
        for(JsonNode c:catalog) if(template.equals(c.path("id").asText())) {
            ObjectNode result=(ObjectNode)c.deepCopy();
            result.put("id",id);
            result.putArray("effects");
            catalog.add(result);
            return result;
        }
        throw new AssertionError(template);
    }

    private ObjectNode add(ObjectNode card,String event,String action,int min) {
        var rule=card.withArray("effects").addObject().put("event",event)
            .put("optional",event.startsWith("COUNTER")||event.equals("ACTIVATE")).put("limit","COPY");
        rule.putObject("cost").put("gauge",0).put("life",0).put("discard",0);
        var conditions=rule.putArray("conditions");
        if(min>0)conditions.addObject().put("type","TURN_MIN").put("value",min);
        rule.putArray("steps").addObject().put("type",action).put("count",1).put("ifSuccess",false);
        return rule;
    }

    private Opening start(boolean aFirst,String[] first,String[] second) {
        var random=new SecureRandom() {
            @Override public boolean nextBoolean() {return aFirst;}
            @Override public int nextInt(int bound) {return bound-1;}
        };
        return new Opening(deck(aFirst?first:second),deck(aFirst?second:first),random,new MainPhase(catalog));
    }

    @Test void counterIsAvailableToSecondPlayerAtStartOfFirstPlayersThirdTurn() {
        var c=sample("BT01/0057","T62/0001");
        c.putArray("attribute").add("counter");
        add(c,"COUNTER_CALL","NEGATE",3);
        for(boolean first:List.of(true,false)){
            var g=start(first,new String[]{},new String[]{"T62/0001"});
            for(int n=1;n<=3;n++){
                assertEquals(n,g.view(first).turn());
                step(g,first);
                call(g,first,0,n>1);
                var other=g.view(!first);
                if(n<3){
                    assertNull(other.decision());
                    assertEquals(2,other.self().gauge());
                    pass(g,first);
                    assertEquals(n,g.view(!first).turn());
                    pass(g,!first);
                }else{
                    assertTrue(other.decision().mine());
                    assertEquals(1,other.decision().buttons().size());
                    assertEquals("",g.respond(!first,0,10));
                    assertEquals(1,g.view(!first).self().gauge());
                }
            }
        }
    }

    @Test void cardAndOtherEffectsRemainUsableAndThresholdPersists() {
        var c=sample("BT01/0057","T62/0002");
        c.putObject("cost").put("gauge",0).put("life",0);
        add(c,"CAST","HEAL",0);
        add(c,"CAST","DAMAGE",3);
        var g=start(true,Collections.nCopies(4,"T62/0002").toArray(String[]::new),new String[]{});
        for(int n=1;n<=4;n++){
            step(g,true);
            assertEquals("",g.cast(true,0,ReactionsTest.NONE));
            assertEquals(10+n,g.view(true).self().life());
            assertEquals(10-Math.max(0,n-2),g.view(false).self().life());
            pass(g,true);pass(g,false);
        }
    }

    @Test void fieldAbilityUnlocksWithoutCallingAgainAndKeepsOtherConditions() {
        var c=sample("BT01/0046","T62/0003");
        var r=add(c,"ACTIVATE","HEAL",2);
        r.withArray("conditions").addObject().put("type","LIFE").put("value",10);
        var g=start(true,new String[]{"T62/0003"},new String[]{});
        step(g,true);call(g,true,0,false);
        assertTrue(g.view(true).activeSlots().isEmpty());
        assertFalse(g.ability(true,"ACTIVATE",0,"left").isEmpty());
        pass(g,true);pass(g,false);step(g,true);
        assertTrue(g.view(true).activeSlots().contains("left"));
        assertEquals("",g.ability(true,"ACTIVATE",0,"left"));
        assertEquals("",g.respond(true,0,100));
        assertEquals(11,g.view(true).self().life());
        pass(g,true);pass(g,false);step(g,true);
        assertTrue(g.view(true).activeSlots().isEmpty());
    }

    @Test void onlyPositiveWholeTurnNumbersAreSupported() {
        var r=add(sample("BT01/0046","T62/0004"),"CALL","DRAW",1);
        var cond=(ObjectNode)r.path("conditions").get(0);
        assertTrue(ToolEffects.supported(r));
        cond.put("value",999);assertTrue(ToolEffects.supported(r));
        for(int n:List.of(0,-1,1000)){
            cond.put("value",n);assertFalse(ToolEffects.supported(r));
        }
        cond.put("value",1.5);assertFalse(ToolEffects.supported(r));
        cond.put("value","3");assertFalse(ToolEffects.supported(r));
    }
}
