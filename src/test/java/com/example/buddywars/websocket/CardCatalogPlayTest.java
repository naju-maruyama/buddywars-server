package com.example.buddywars.websocket;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.security.SecureRandom;
import java.util.*;
import org.junit.jupiter.api.*;
import static org.junit.jupiter.api.Assertions.*;
import static com.example.buddywars.websocket.FinalPhaseTest.*;

/** 1 ID につき独立した盤面。宣言できるだけでなく、配置・消費・解決結果も検査する。 */
class CardCatalogPlayTest {
    @TestFactory List<DynamicTest> registeredCards() throws Exception {
        List<DynamicTest> tests=new ArrayList<>();
        Set<String> ids=new HashSet<>();
        try(var in=getClass().getResourceAsStream("/static/data/cards.json")) {
            JsonNode cards=new ObjectMapper().readTree(in);
            for(JsonNode data:cards) {
                String id=data.path("id").asText();
                assertTrue(ids.add(id),id);
                tests.add(DynamicTest.dynamicTest(id+" "+data.path("name").asText(),()->new Table().exercise(data,cards)));
            }
        }
        assertFalse(tests.isEmpty());
        return tests;
    }
    static class Table {
        final Opening.Side a=side(),b=side();
        final List<String> log=new ArrayList<>();
        final Combat combat=new Combat(rules,log::add);
        final Reactions flow=new Reactions(a,b,rules,combat,log::add,new SecureRandom());
        void exercise(JsonNode data,JsonNode cards) {
            combat.flow=flow;
            a.gauge=10;
            String id=data.path("id").asText();
            var piece=card(id);
            a.hand.set(0,piece);
            if(data.path("battleRules").has("counter")) {
                counter(id);
            } else if(rules.plan(a,0)!=null) {
                for(var c:cards) if("モンスター".equals(c.path("type").asText()))a.drop.add(card(c.path("id").asText()));
                if(data.path("cost").has("sacrifice") || data.path("cost").has("destroyOwnSize"))
                    a.monsters.put("left",unit("OR01/0003"));
                var plan=rules.plan(a,0);
                assertEquals("",plan.reason());
                String slot=plan.targets().get(0).slot();
                var pay=new MainPhase.Choice(0,a.at(slot)!=null,plan.soulChoices().isEmpty()?-1:plan.soulChoices().get(0),
                        plan.discard()>0?List.of(1):List.of());
                assertEquals("",rules.declare(a,plan.op(),0,pay,log::add,flow));
                assertSame(piece,a.at(slot));
                assertEquals(10-data.path("cost").path("gauge").asInt(),a.gauge);
                assertTrue(rules.total(a)<=3);
                if(flow.waiting())assertTrue(flow.answer(a,-1));
            } else if("必殺技".equals(data.path("type").asText())) {
                b.life=4;
                switch(id){
                    case "BT01/0016" -> a.monsters.put("center",unit("BT01/0006"));
                    case "BT01/0074" -> {
                        for(String code:List.of("0068","0096","0097","0070","0099"))a.drop.add(card("BT01/"+code));
                        a.monsters.put("left",unit("BT01/0069"));
                    }
                    case "TD02/0015" -> a.item=card("BT01/0104");
                }
                assertEquals("",rules.special.use(a,b,0,false,combat,log::add));
                assertTrue(a.drop.contains(piece));
                assertTrue(b.life<4 || a.finish!=null);
            } else if(rules.special.plans(a,b,true).containsKey(0)) {
                assertEquals("",rules.special.use(a,b,0,true,combat,log::add));
                assertSame(piece,a.sets.get(0).card());
            } else {
                a.drop.add(card("BT01/0056"));a.drop.add(card("BT01/0092"));
                b.monsters.put("left",unit("BT01/0046"));b.monsters.put("right",unit("BT01/0005"));
                b.item=card("BT01/0104");
                var p=rules.spells.plans(a,b).get(0);
                assertNotNull(p,id);
                assertEquals("",p.reason());
                var pay=new SpellPhase.Choice(p.targets().isEmpty()?-1:0,p.discard()>0?List.of(1):List.of(),
                        p.recoverable().subList(0,p.limit()));
                assertEquals("",rules.spells.cast(a,b,0,pay,combat,log::add));
                assertTrue(a.drop.contains(piece));
            }
            flow.drain();
            assertFalse(flow.waiting(),log.toString());
            assertEquals(-1,Decisions.indexOf(a.hand,piece));
        }
        void choose(int i) {
            assertTrue(flow.answer(a,i),log.toString());
            flow.drain();
        }
        void counter(String id) {
            switch(id) {
                case "BT01/0030" -> {
                    flow.declareCall(b,card("BT01/0046"),"left",()->fail("negated call"));
                    choose(0);
                    assertEquals(1,b.drop.size());
                }
                case "BT01/0059" -> {
                    flow.spell(b,card("BT01/0057"),()->fail("negated spell"),()->b.life++);
                    choose(0);assertEquals(11,b.life);
                }
                case "BT01/0023","BT01/0024","BT01/0088","BT01/0102","BT01/0058","BT01/0040" -> {
                    boolean weapon=id.equals("BT01/0040");
                    if(weapon)b.item=card("BT01/0104");
                    else b.monsters.put("left",unit("BT01/0046"));
                    assertEquals("",combat.attack(b,a,false,List.of(weapon?"item":"left"),"player",0));
                    choose(0);
                    if(flow.waiting())choose(0);
                    assertNotNull(combat.view(a,b,false,false,0).last());
                    if(weapon)assertNull(b.item);
                    if(id.equals("BT01/0058"))assertTrue(b.monsters.isEmpty());
                    if(id.equals("BT01/0024"))assertEquals(11,a.gauge);
                    if(!Set.of("BT01/0102","BT01/0023").contains(id))assertEquals(10,a.life);
                    assertTrue(b.battleMods.isEmpty());
                }
                default -> {
                    a.monsters.put("left",unit("OR01/0002"));
                    if(id.equals("BT01/0101"))b.sets.add(new SpecialCards.Placed(card("BT01/0067"),List.of()));
                    if(id.equals("ZD01/0025"))a.item=card("BT01/0104");
                    if(id.equals("BT01/0033"))for(int i=0;i<6;i++)a.drop.add(card("BT01/0056"));
                    assertTrue(flow.quick(a,0),id);
                    for(int i=0;i<5 && flow.waiting();i++)choose(0);
                    switch(id) {
                        case "BT01/0015","BT01/0087","BT01/0050" -> assertTrue(a.hand.contains(card("OR01/0002")));
                        case "BT01/0020" -> assertEquals(12,a.gauge);
                        case "BT01/0033" -> {assertTrue(a.drop.isEmpty());assertEquals(3,a.monsters.size());}
                        case "BT01/0072","ZD01/0025" -> assertTrue(a.mod(a.at("left")).power()>0);
                        case "BT01/0101" -> {assertTrue(b.sets.isEmpty());assertEquals(4,a.hand.size());}
                        case "ZD01/0009" -> assertTrue(a.monsters.isEmpty());
                        default -> fail("Add outcome check for "+id);
                    }
                }
            }
        }
    }
}
