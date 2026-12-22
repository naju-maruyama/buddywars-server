package com.example.buddywars.websocket;

import com.example.buddywars.deck.DeckDtos.DeckCardDto;
import com.example.buddywars.deck.DeckService.BattleDeck;
import com.example.buddywars.websocket.Opening.Piece;
import com.example.buddywars.websocket.Opening.Side;
import com.example.buddywars.websocket.MainPhase.Choice;
import com.example.buddywars.websocket.MainPhase.Monster;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import java.security.SecureRandom;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class MainPhaseTest {
    private static final MainPhase rules = new MainPhase();
    private final List<String> log = new ArrayList<>();
    private static Piece card(String id) { return new Piece(id,false); }
    private static Monster monster(String id) { return new Monster(card(id),List.of()); }
    private final Side s = new Side("ドラゴンW",new Piece("BT01/0056",true),
            new ArrayList<>(Collections.nCopies(49,card("BT01/0009"))));
    private Choice at(int i) { return new Choice(i,false,-1,List.of()); }
    private String play(String op, int index, Choice c) { return rules.place(s,op,index,c,log::add); }

    @Test void mainOnlyAndPrivatePlans() throws Exception {
        var deck = new BattleDeck(1L,"test","マジックW","BT01/0056",List.of(
                new DeckCardDto("BT01/0056",50,50)));
        var game = new Opening(deck,deck,new SecureRandom(),rules);
        boolean host = game.view(true).first().equals("A");
        assertFalse(game.play(host,"CALL_BUDDY",-1,at(0)).isEmpty());
        assertEquals("",game.play(host,"NEXT_PHASE",-1,null));
        var before = game.view(host);
        assertFalse(before.plays().isEmpty());
        assertTrue(game.view(!host).plays().isEmpty());
        assertFalse(game.play(!host,"CALL_BUDDY",-1,at(0)).isEmpty());
        assertFalse(game.play(host,"CALL",-1,at(0)).isEmpty());
        assertFalse(game.play(host,"EQUIP",0,at(0)).isEmpty());
        assertFalse(game.play(host,"CALL",99,at(0)).isEmpty());
        assertFalse(game.play(host,"CALL",0,null).isEmpty());
        assertFalse(game.play(host,"CALL",0,at(3)).isEmpty());
        assertEquals(before,game.view(host));
        assertEquals(2,game.version());
        assertFalse(game.play(host,"CALL_BUDDY",-1,at(0)).isEmpty());
        assertFalse(before.plays().containsKey(-1));
        assertEquals("",game.play(host,"CALL_BUDDY",0,at(0)));
        assertEquals(before.self().buddy(),game.view(host).self().buddy());
        assertTrue(game.view(host).self().buddyUsed());
        assertEquals(11,game.view(host).self().life());
        assertFalse(game.play(host,"CALL_BUDDY",0,at(1)).isEmpty());
        assertTrue(game.view(!host).opponent().monsters().get("left").card().secret());
        assertFalse(game.play(host,"CALL_BUDDY",-1,at(0)).isEmpty());
        assertEquals("",game.play(host,"CALL",1,at(1)));
        assertEquals(4,game.view(host).hand().size());
        assertEquals(2,game.view(host).self().size());
        assertEquals(game.view(host).self(),game.view(!host).opponent());
        assertFalse(new ObjectMapper().writeValueAsString(game.view(!host).opponent()).contains("handIndex"));
        assertEquals("",game.play(host,"NEXT_PHASE",-1,null));
        assertFalse(game.play(host,"CALL",0,at(0)).isEmpty());
    }

    @Test void replaceAndSizeZero() {
        s.monsters.put("right",monster("BT01/0001"));
        assertEquals(List.of(new MainPhase.Target("right",List.of())),rules.plans(s).get(0).targets());
        assertFalse(play("CALL",0,at(0)).isEmpty());
        assertTrue(s.drop.isEmpty());
        assertEquals(3,rules.total(s));
        s.hand.set(1,card("OR01/0002"));
        assertEquals("",play("CALL",1,at(0)));
        assertEquals(3,rules.total(s));
        assertEquals("",play("CALL",0,new Choice(0,true,-1,List.of())));
        assertEquals(List.of(card("BT01/0001")),s.drop);
        assertEquals(1,rules.total(s));
    }

    @Test void equipDiscardDistinctFromItemAndNoSecondEquip() {
        Piece sword = card("TD01/0013");
        s.hand.set(3,sword);
        var before = List.copyOf(s.hand);
        for (var bad : List.of(List.<Integer>of(),List.of(3),List.of(0,0),List.of(-2),List.of(6)))
            assertFalse(play("EQUIP",3,new Choice(0,false,-1,bad)).isEmpty());
        assertEquals(before,s.hand);
        assertTrue(log.isEmpty());
        assertEquals(2,s.gauge);
        assertEquals("",play("EQUIP",3,new Choice(0,false,-1,List.of(0))));
        assertEquals(sword,s.item);
        assertEquals(4,s.hand.size());
        assertEquals(1,s.gauge);
        assertEquals(List.of(before.get(0)),s.drop);
        s.hand.set(0,card("BT01/0104"));
        assertFalse(play("EQUIP",0,at(0)).isEmpty());
        assertEquals(sword,s.item);
    }

    @Test void lifeAndGaugeCannotBeOverdrawn() {
        s.hand.set(0,card("BT01/0001"));
        s.hand.set(1,card("BT01/0011"));
        s.life=1;
        assertFalse(play("CALL",0,at(0)).isEmpty());
        assertFalse(play("EQUIP",1,at(0)).isEmpty());
        assertEquals(2,s.gauge);
        s.life=2;
        assertEquals("",play("EQUIP",1,at(0)));
        assertEquals(1,s.life);
    }

    @Test void deckSoulStaysPrivateUntilDrop() throws Exception {
        s.hand.set(0,card("PR/0001"));
        s.pile.addFirst(card("BT01/0003"));
        assertEquals("",play("CALL",0,at(0)));
        assertEquals(1,s.gauge);
        var f = s.field(rules);
        assertEquals(1,f.monsters().get("left").soulCount());
        assertFalse(new ObjectMapper().writeValueAsString(f).contains("BT01/0003"));
        assertEquals("",play("CALL",0,new Choice(0,true,-1,List.of())));
        assertEquals(List.of(card("PR/0001"),card("BT01/0003")),s.drop);
        assertTrue(f.drop().isEmpty());
    }

    @Test void sacrificeAndReplacementChargeOnlyOnce() {
        s.hand.set(0,card("BT01/0018"));
        assertFalse(play("CALL",0,at(0)).isEmpty());
        s.monsters.put("center",monster("BT01/0017"));
        assertEquals("",play("CALL",0,new Choice(1,true,-1,List.of())));
        assertEquals(List.of(card("BT01/0017")),s.drop);
        assertEquals(2,s.monsters.get("center").soul().size());
        assertEquals(0,s.gauge);
    }

    @Test void dropRaceAndDistinctCondition() {
        s.hand.set(0,card("BT01/0039"));
        s.drop.add(card("BT01/0003"));
        assertFalse(play("CALL",0,at(0)).isEmpty());
        s.drop.add(card("BT01/0017"));
        assertFalse(play("CALL",0,new Choice(0,false,0,List.of())).isEmpty());
        assertEquals("",play("CALL",0,new Choice(0,false,1,List.of())));
        assertEquals(List.of(card("BT01/0017")),s.monsters.get("left").soul());
        s.hand.set(0,card("BT01/0089"));
        s.gauge=2;
        s.drop.addAll(Collections.nCopies(4,card("BT01/0062")));
        assertFalse(play("CALL",0,at(1)).isEmpty());
        s.drop.addAll(List.of(card("BT01/0018"),card("BT01/0038"),card("BT01/0063")));
        assertEquals("",play("CALL",0,at(1)));
        assertEquals(3,rules.total(s));
    }

    @Test void destroyThreeSizeAndTakeThreeSoul() {
        s.hand.set(0,card("OR01/0001"));
        s.gauge=3;
        s.monsters.put("right",monster("BT01/0003"));
        assertFalse(play("CALL",0,at(1)).isEmpty());
        s.monsters.put("left",monster("BT01/0009"));
        assertEquals("",play("CALL",0,at(1)));
        assertEquals(0,s.gauge);
        assertEquals(2,s.drop.size());
        assertEquals(1,s.monsters.size());
        assertEquals(3,s.monsters.get("center").soul().size());
        assertEquals(40,s.pile.size());
    }
}
