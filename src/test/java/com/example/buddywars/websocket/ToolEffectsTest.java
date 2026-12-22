package com.example.buddywars.websocket;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import java.util.*;
import java.security.SecureRandom;
import org.junit.jupiter.api.Test;
import static com.example.buddywars.websocket.FinalPhaseTest.*;
import static org.junit.jupiter.api.Assertions.*;

class ToolEffectsTest {
    private final ObjectMapper mapper=new ObjectMapper();
    private final ArrayNode catalog=(ArrayNode)MainPhase.readCatalog();
    private final Opening.Side me=side(),foe=side();
    private MainPhase gameRules;
    private Combat fight;
    private Reactions flow;
    private ObjectNode copy(String source,String id){
        for(JsonNode c:catalog)if(source.equals(c.path("id").asText())){
            ObjectNode clone=(ObjectNode)c.deepCopy();
            clone.put("id",id);catalog.add(clone);return clone;
        }
        throw new AssertionError(source);
    }
    private void start(){
        // 実際の配札と同じく、同名でも別々の個体を使う。
        for(var s:List.of(me,foe))s.hand.replaceAll(p->new Opening.Piece(p.id(),p.secret()));
        gameRules=new MainPhase(catalog);
        fight=new Combat(gameRules,m->{});
        flow=new Reactions(me,foe,gameRules,fight,m->{},new SecureRandom());
        fight.flow=flow;
    }
    private ObjectNode row(String event,String...steps){
        var o=mapper.createObjectNode().put("event",event).put("optional",false).put("limit","NONE");
        o.putObject("cost").put("discard",0).put("life",0).put("gauge",0);
        o.putArray("conditions");
        var a=o.putArray("steps");
        for(String step:steps)a.addObject().put("type",step).put("count",1).put("ifSuccess",false);
        return o;
    }
    private void select(Opening.Side s,int index){assertTrue(flow.answer(s,index));flow.drain();}
    @Test void actualStudioSavedMonster() throws Exception {
        try(var in=getClass().getResourceAsStream("/studio6-monster.json")){catalog.add(mapper.readTree(in));}
        start();
        me.hand.set(0,card("V6/0001"));
        assertEquals("",gameRules.declare(me,"CALL",0,new MainPhase.Choice(0,false,-1,List.of()),m->{},flow));
        assertEquals("検証の星竜・改",flow.view(me,0).title());
        assertTrue(flow.view(foe,0).buttons().isEmpty());
        select(me,0);
        assertEquals(6,me.hand.size());assertEquals(1,me.gauge);
    }
    @Test void multiCastAndConditionalSequence(){
        var c=copy("BT01/0057","V6/0002");
        var r=row("CAST","HEAL","DAMAGE","GAUGE","DRAW","MILL","FOE_MILL");
        r.withArray("conditions").addObject().put("type","LIFE").put("value",10);
        c.putArray("effects").add(r);
        start();
        me.hand.set(0,card("V6/0002"));int deck=me.pile.size();
        assertEquals("",gameRules.spells.cast(me,foe,0,ReactionsTest.NONE,fight,m->{}));
        flow.drain();
        assertEquals(11,me.life);assertEquals(9,foe.life);assertEquals(deck-3,me.pile.size());
        assertEquals(2,me.gauge);assertEquals(2,me.drop.size()); // 基本コスト1を払い、効果で1補充assertEquals(1,foe.drop.size());
        flow.trigger(me,card("V6/0002"),"CAST");flow.drain();
        assertEquals(11,me.life);
    }
    @Test void failedStepSkipsOnlyGatedStep(){
        var r=row("CALL","DRAIN","DRAW","HEAL");
        ((ObjectNode)r.path("steps").get(0)).put("count",3);
        ((ObjectNode)r.path("steps").get(1)).put("ifSuccess",true);
        copy("BT01/0046","V6/0003").putArray("effects").add(r);
        start();me.monsters.put("left",unit("V6/0003"));flow.onCall(me,"left",me.at("left"));
        assertEquals(0,foe.gauge);assertEquals(6,me.hand.size());assertEquals(11,me.life);
    }
    @Test void fieldOnlyAndLimitAndTimer(){
        var r=row("COUNTER_ATTACK","NEGATE").put("limit","ID").put("optional",true);
        copy("BT01/0046","V6/0004").putArray("effects").add(r);
        start();me.hand.set(0,card("V6/0004"));foe.monsters.put("right",unit("BT01/0046"));
        flow.attack(foe,List.of("right"),"player",()->{});
        assertFalse(flow.waiting());int life=me.life;
        me.monsters.put("left",unit("V6/0004"));me.monsters.put("right",unit("V6/0004"));
        flow.attack(foe,List.of("right"),"player",()->{});
        assertEquals(2,flow.view(me,0).buttons().size());select(me,0);assertEquals(life,me.life);
        flow.attack(foe,List.of("right"),"player",()->{});assertFalse(flow.waiting());
        me.resetTurn();flow.attack(foe,List.of("right"),"player",()->{});
        assertTrue(flow.tick(30001));assertFalse(flow.waiting());
    }
    @Test void handCounterSpellPaidOnlyOnce(){
        var c=copy("BT01/0057","V6/0005");c.putArray("attribute").add("counter");
        c.putObject("cost").put("gauge",1).put("life",0);
        c.putArray("effects").add(row("COUNTER_SPELL","NEGATE","HEAL").put("optional",true));
        start();me.hand.set(0,card("V6/0005"));
        flow.spell(foe,card("BT01/0057"),()->fail("should be negated"),()->{});
        assertFalse(flow.answer(foe,0));select(me,0);
        assertEquals(1,me.gauge);assertEquals(11,me.life);assertEquals(5,me.hand.size());
        assertEquals("V6/0005",me.drop.get(0).id());
    }
    @Test void spellFromHandPaidAndFree(){
        var c=copy("BT01/0046","V6/0006");
        var spell=copy("BT01/0057","V6/0007");spell.putObject("cost").put("gauge",2).put("life",0);
        var rows=c.putArray("effects");
        for(boolean free:List.of(false,true)){
            var r=row(free?"END":"MAIN","CAST_FROM_HAND");
            ((ObjectNode)r.get("steps").get(0)).put("cardId","V6/0007").put("free",free);
            rows.add(r);
        }
        start();me.monsters.put("left",unit("V6/0006"));
        for(String event:List.of("MAIN","END")){
            me.hand.set(0,card("V6/0007"));flow.fieldEvent(me,event);flow.drain();select(me,0);
            assertEquals(0,me.gauge);
        }
        assertEquals(8,foe.life);
    }
    @Test void unpaidCallDoesNotSpendTriggerPrice(){
        var r=row("CALL","CALL_FROM_HAND");
        ((ObjectNode)r.get("cost")).put("gauge",1);
        ((ObjectNode)r.get("steps").get(0)).put("cardId","OR01/0003").put("free",false);
        copy("BT01/0046","V6/0008").putArray("effects").add(r);
        start();me.gauge=3;me.monsters.put("left",unit("V6/0008"));me.hand.set(0,card("OR01/0003"));
        flow.onCall(me,"left",me.at("left"));assertFalse(flow.waiting());assertEquals(3,me.gauge);
        me.gauge=4;flow.onCall(me,"left",me.at("left"));select(me,0);
        assertEquals("OR01/0003",me.at("left").id());assertEquals(0,me.gauge);
    }
    @Test void newIdsForSetAndFinisher(){
        copy("BT01/0073","V6/0009");copy("TD01/0015","V6/0010");
        start();me.gauge=10;foe.life=4;
        me.hand.set(0,card("V6/0009"));assertEquals("",gameRules.special.use(me,foe,0,true,fight,m->{}));
        assertEquals(1,me.sets.size());
        me.hand.set(0,card("V6/0010"));assertEquals("",gameRules.special.use(me,foe,0,false,fight,m->{}));
        assertTrue(foe.life<4);
    }
    @Test void phaseChangesAndOncePerCopy(){
        var r=row("MAIN","HEAL").put("limit","COPY");
        copy("BT01/0046","V6/0011").putArray("effects").add(r).add(row("END","GAUGE"));
        start();me.monsters.put("left",unit("V6/0011"));
        flow.fieldEvent(me,"MAIN");flow.fieldEvent(me,"MAIN");flow.drain();assertEquals(11,me.life);
        me.resetTurn();flow.fieldEvent(me,"MAIN");flow.drain();assertEquals(12,me.life);
        assertFalse(ToolEffects.supported(row("CALL","UNKNOWN")));
        assertFalse(ToolEffects.supported(row("AURA","DRAW")));
    }

    @Test void endTurnWaitsForOptionalEffect(){
        var c=copy("BT01/0046","V6/0012");
        c.putArray("effects").add(row("END","HEAL").put("optional",true)).add(row("MAIN_END","DRAW"));
        start();
        var game=new Opening(deck("V6/0012"),deck(),new SecureRandom(){
            @Override public boolean nextBoolean(){return true;}
            @Override public int nextInt(int bound){return bound-1;}
        },gameRules);
        step(game,true);call(game,true,0,false);
        assertEquals("",game.play(true,"END_TURN",-1,null));
        assertTrue(game.view(true).decision().mine());
        assertEquals(6,game.view(true).hand().size());
        assertEquals("A",game.view(true).active());
        assertEquals("",game.respond(true,0,2));
        assertEquals("B",game.view(true).active());
        assertEquals(11,game.view(true).self().life());
        assertEquals(7,game.view(false).hand().size());
    }
    @Test void handDiscardCancelIsAtomicAndPrivate(){
        var r=row("ACTIVATE","DRAW").put("optional",true).put("limit","COPY");
        ((ObjectNode)r.get("cost")).put("discard",2).put("life",1);
        copy("BT01/0046","V6/0013").putArray("effects").add(r);
        start();me.monsters.put("left",unit("V6/0013"));
        assertTrue(flow.activate(me,"left"));select(me,0);select(me,0);
        assertTrue(flow.view(foe,1).buttons().isEmpty());select(me,-1);
        assertEquals(10,me.life);assertEquals(6,me.hand.size());assertTrue(me.drop.isEmpty());
        assertTrue(flow.activate(me,"left"));select(me,0);select(me,0);select(me,0);
        assertEquals(9,me.life);assertEquals(5,me.hand.size());assertEquals(2,me.drop.size());
        assertFalse(flow.activate(me,"left"));
    }
    @Test void attackTriggerAndFieldBuff(){
        var r=row("ATTACK","BUFF");
        ((ObjectNode)r.path("steps").get(0)).put("stat","POWER").put("count",4000).put("duration","battle");
        copy("BT01/0046","V6/0014").putArray("effects").add(r);
        start();me.monsters.put("left",unit("V6/0014"));
        flow.attack(me,List.of("left"),"player",()->{});
        assertTrue(flow.view(me,1).mine());select(me,0);
        assertTrue(foe.life<10);assertTrue(me.battleMods.isEmpty());
    }
}
