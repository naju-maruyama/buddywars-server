package com.example.buddywars.websocket;

import com.example.buddywars.deck.DeckDtos.DeckCardDto;
import com.example.buddywars.deck.DeckService.BattleDeck;
import com.example.buddywars.websocket.Opening.Piece;
import com.example.buddywars.websocket.Opening.Side;
import com.example.buddywars.websocket.MainPhase.Monster;
import com.example.buddywars.websocket.SpellPhase.Choice;
import com.example.buddywars.websocket.SpellPhase.Target;
import java.security.SecureRandom;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class SpellPhaseTest {
    static final MainPhase rules = new MainPhase();
    static final Choice none = new Choice(-1,List.of(),List.of());
    static Piece card(String id) { return new Piece(id,false); }
    static Side side() { return new Side("test",card("BT01/0009"),Collections.nCopies(49,card("BT01/0046"))); }
    static Monster unit(String id) { return new Monster(card(id),List.of()); }
    static Choice target(int i) { return new Choice(i,List.of(),List.of()); }
    static Choice recover(Integer... indices) { return new Choice(-1,List.of(),List.of(indices)); }
    final Side a=side(), b=side();
    final List<String> log = new ArrayList<>();
    final Combat combat = new Combat(rules,log::add);
    SpellPhase.Plan select(String id) {
        a.hand.set(0,card(id));
        return rules.spells.plans(a,b).get(0);
    }
    String cast(Choice c) { return rules.spells.cast(a,b,0,c,combat,log::add); }

    @Test void healChargeAndDrawAreDifferentDeckOperations() {
        select("ZD01/0008");
        assertEquals("",cast(none));
        assertEquals(12,a.life);
        assertEquals(2,a.gauge);
        select("OR01/0004");
        assertEquals("",cast(none));
        assertEquals(13,a.life);
        assertEquals(3,a.gauge);
        assertEquals(41,a.pile.size());
        assertEquals(4,a.hand.size());
        select("PR/0013");
        assertEquals("",cast(none));
        assertEquals(39,a.pile.size());
        assertEquals(5,a.hand.size());
        assertEquals(0,a.gauge);
        assertEquals(3,a.drop.size());
        assertFalse(log.toString().contains("多田"));
    }

    @Test void discountIsWorldSpecificAndOnceIsSharedAcrossCopies() {
        a.gauge=0;
        select("BT01/0031");
        assertFalse(cast(none).isEmpty());
        a.monsters.put("right",unit("BT01/0005"));
        assertEquals(3,select("PR/0013").gauge());
        assertFalse(cast(none).isEmpty());
        assertEquals(0,select("BT01/0031").gauge());
        assertEquals("",cast(none));
        assertEquals(7,a.hand.size());
        assertFalse(select("BT01/0031").reason().isEmpty());
        assertFalse(cast(none).isEmpty());
        assertEquals(1,a.drop.size());
    }

    @Test void buddyBoostAfterBuddyCallAndAfterRemoval() {
        select("PR/0014");
        assertEquals("",cast(none));
        assertEquals(3,a.gauge);
        a.hand.set(0,card("BT01/0009"));
        assertEquals("",rules.place(a,"CALL_BUDDY",0,new MainPhase.Choice(0,false,-1,List.of()),log::add));
        assertEquals(card("BT01/0009"),a.buddy);
        select("PR/0014");
        assertEquals("",cast(none));
        assertEquals(5,a.gauge);
        combat.destroy(a,"left");
        select("PR/0014");
        assertEquals("",cast(none));
        assertEquals(6,a.gauge);
    }

    @Test void sizesOwnersAndEmptyCenterAreRecheckedBeforePayment() {
        a.monsters.put("center",unit("BT01/0009"));
        b.monsters.put("right",unit("BT01/0003"));
        assertFalse(select("ZD01/0023").reason().isEmpty());
        assertFalse(cast(target(0)).isEmpty());
        assertEquals(List.of(new Target(false,"right")),select("BT01/0099").targets());
        assertFalse(cast(target(1)).isEmpty());
        assertEquals(List.of(new Target(true,"center")),select("BT01/0070").targets());
        assertEquals(2,a.gauge);
        assertEquals("",cast(target(0)));
        assertTrue(a.monsters.isEmpty());
        a.gauge=2;
        select("ZD01/0023");
        assertEquals("",cast(target(0)));
        assertTrue(b.monsters.isEmpty());
        a.monsters.put("left",unit("BT01/0009"));
        a.gauge=2;
        assertTrue(select("BT01/0022").targets().isEmpty());
        assertFalse(cast(target(0)).isEmpty());
        b.monsters.put("left",unit("BT01/0003"));
        assertEquals("",cast(target(0)));
        assertTrue(b.monsters.isEmpty());
        assertFalse(a.monsters.isEmpty());
        a.gauge=2;
        select("BT01/0099");
        b.monsters.put("left",unit("BT01/0003"));
        assertEquals("",cast(target(0)));
        assertTrue(b.monsters.isEmpty());
    }

    @Test void itemCostExcludesSpellAndDoesNotPartiallyCommit() {
        a.item=card("BT01/0104");
        b.item=card("BT01/0103");
        b.rested.add("item");
        assertEquals(2,select("BT01/0100").targets().size());
        for (var discard : List.of(List.<Integer>of(),List.of(0),List.of(2,2),List.of(-1),List.of(6)))
            assertFalse(cast(new Choice(1,discard,List.of())).isEmpty());
        assertTrue(log.isEmpty() && a.drop.isEmpty() && b.drop.isEmpty());
        assertEquals(6,a.hand.size());
        assertEquals("",cast(new Choice(1,List.of(2),List.of())));
        assertEquals(4,a.hand.size());
        assertEquals(List.of(card("BT01/0046"),card("BT01/0100")),a.drop);
        assertEquals(List.of(card("BT01/0103")),b.drop);
        assertNotNull(a.item);
        assertNull(b.item);
        assertTrue(b.rested.isEmpty());
    }

    @Test void recoveryPreservesInstancesOrderAndRaces() {
        assertFalse(select("BT01/0007").reason().isEmpty());
        assertFalse(cast(none).isEmpty());
        Piece sec=new Piece("BT01/0056",true), normal=card("BT01/0056");
        a.drop.addAll(List.of(normal,card("BT01/0017"),sec));
        assertEquals(List.of(0,2),select("BT01/0007").recoverable());
        for (var bad : List.of(recover(1),recover(0,0),recover(2,3),recover(0,2,0)))
            assertFalse(cast(bad).isEmpty());
        assertEquals(2,a.gauge);
        assertEquals("",cast(recover(2,0)));
        assertEquals(List.of(sec,normal),a.hand.subList(5,7));
        assertEquals(List.of(card("BT01/0017"),card("BT01/0007")),a.drop);
        assertEquals(List.of(0),select("ZD01/0024").recoverable());
        assertEquals("",cast(recover(0)));
        assertEquals(card("BT01/0017"),a.hand.get(6));
    }

    @Test void recoveryCanStopAtOneOrExplicitlyTakeNothing() {
        a.drop.addAll(List.of(card("BT01/0006"),card("BT01/0004")));
        select("BT01/0007");
        assertEquals("",cast(recover(1)));
        assertEquals(6,a.hand.size());
        select("BT01/0007");
        assertEquals("",cast(none));
        assertEquals(5,a.hand.size());
        assertEquals(0,a.gauge);
        assertEquals(card("BT01/0006"),a.drop.get(0));
    }

    @Test void sweepHonorsBoundarySoulguardAndProtection() {
        b.monsters.put("left",unit("BT01/0004"));
        b.monsters.put("center",new Monster(card("BT01/0001"),List.of(card("BT01/0003"))));
        b.monsters.put("right",unit("OR01/0001"));
        select("BT01/0019");
        assertEquals("",cast(none));
        assertFalse(b.monsters.containsKey("left"));
        assertTrue(b.monsters.get("center").soul().isEmpty());
        assertTrue(b.monsters.containsKey("right"));
        a.gauge=2;
        select("BT01/0057");
        assertEquals("",cast(none));
        assertEquals(10,b.life);
        select("BT01/0010");
        assertEquals("",cast(none));
        assertEquals(Set.of("right"),b.monsters.keySet());
    }

    @Test void apocalypseLocksExistingMonstersOnly() {
        a.monsters.put("left",unit("BT01/0009"));
        a.item=card("BT01/0104");
        b.monsters.put("left",unit("BT01/0003"));
        select("BT01/0010");
        assertEquals("",cast(none));
        assertTrue(b.monsters.isEmpty());
        assertEquals(List.of("item"),combat.view(a,b,true,false,0).ready());
        assertFalse(combat.attack(a,b,false,List.of("left","item"),"player",1).isEmpty());
        assertEquals("",rules.place(a,"CALL",0,new MainPhase.Choice(0,true,-1,List.of()),log::add));
        assertTrue(combat.view(a,b,true,false,0).ready().contains("left"));
    }

    private static Opening game(String id) {
        boolean monster=id.equals("BT01/0057") || id.equals("BT01/0010");
        var deck=new BattleDeck(1L,"test","test","BT01/0005",List.of(
            new DeckCardDto("BT01/0005",monster?2:1,0),new DeckCardDto(id,monster?48:49,0)));
        return new Opening(deck,deck,new SecureRandom(){
            @Override public int nextInt(int bound){return bound-1;}
        },rules);
    }
    private static void step(Opening game, boolean host, String op) {
        assertEquals("",game.play(host,op,-1,null));
    }
    private static void pass(Opening game, boolean host) {
        step(game,host,"END_TURN");
    }

    @Test void onlyActiveSeatSeesCandidatesAndTurnResetsLimit() {
        var g=game("BT01/0031");
        boolean host=g.view(true).first().equals("A");
        assertTrue(g.view(host).spells().isEmpty());
        assertFalse(g.cast(host,0,none).isEmpty());
        step(g,host,"NEXT_PHASE");
        long before=g.version();
        assertEquals(6,g.view(host).spells().size());
        assertTrue(g.view(!host).spells().isEmpty());
        assertFalse(g.cast(!host,0,none).isEmpty());
        assertFalse(g.cast(host,-1,none).isEmpty());
        assertFalse(g.cast(host,0,null).isEmpty());
        assertFalse(g.cast(host,0,target(0)).isEmpty());
        assertEquals(before,g.version());
        assertEquals("",g.cast(host,0,none));
        assertEquals(before+1,g.version());
        assertFalse(g.cast(host,0,none).isEmpty());
        pass(g,host);
        pass(g,!host);
        step(g,host,"NEXT_PHASE");
        assertEquals("",g.cast(host,0,none));
    }

    @Test void damageCanWinAndFurtherActionsAreLocked() {
        var g=game("BT01/0057");
        boolean host=g.view(true).first().equals("A");
        step(g,host,"NEXT_PHASE");
        assertEquals("",g.play(host,"CALL_BUDDY",0,new MainPhase.Choice(0,false,-1,List.of())));
        for (int i=0; i<10; i++) {
            if (g.view(host).hand().isEmpty()) {
                pass(g,host);
                pass(g,!host);
                step(g,host,"NEXT_PHASE");
            }
            assertEquals("",g.cast(host,0,none));
        }
        assertEquals(0,g.view(!host).self().life());
        assertEquals(g.view(host).first(),g.view(!host).winner());
        assertTrue(g.view(host).spells().isEmpty());
        assertFalse(g.cast(host,0,none).isEmpty());
        assertFalse(g.play(host,"NEXT_PHASE",-1,null).isEmpty());
    }

    @Test void attackLockExpiresOnTurnChangeForBothViews() {
        var g=game("BT01/0010");
        boolean host=g.view(true).first().equals("A");
        step(g,host,"NEXT_PHASE");
        assertEquals("",g.play(host,"CALL_BUDDY",0,new MainPhase.Choice(0,false,-1,List.of())));
        assertEquals("",g.cast(host,0,none));
        step(g,host,"NEXT_PHASE");
        assertEquals(Set.of("left"),g.view(!host).opponent().cannotAttack());
        assertTrue(g.view(host).combat().ready().isEmpty());
        pass(g,host);
        assertTrue(g.view(!host).opponent().cannotAttack().isEmpty());
        pass(g,!host);
        step(g,host,"NEXT_PHASE");
        step(g,host,"NEXT_PHASE");
        assertEquals(List.of("left"),g.view(host).combat().ready());
    }

    @Test void lastDeckCardInGaugeEndsGameWithoutOverdrawing() {
        var g=game("OR01/0004");
        boolean host=g.view(true).first().equals("A");
        // ターンを進めて手札を増やし、魔法の効果で最後の1枚を消費する。
        for (int i=0; i<12; i++) {
            pass(g,host);
            pass(g,!host);
        }
        step(g,host,"NEXT_PHASE");
        for (int i=0; i<15; i++) assertEquals("",g.cast(host,0,none));
        assertEquals(2,g.view(host).self().deckCount());
        pass(g,host);
        pass(g,!host);
        step(g,host,"NEXT_PHASE");
        assertEquals(1,g.view(host).self().deckCount());
        assertNull(g.view(host).winner());
        int gauge=g.view(host).self().gauge();
        assertEquals("",g.cast(host,0,none));
        assertEquals(0,g.view(host).self().deckCount());
        assertEquals(gauge,g.view(host).self().gauge());
        assertEquals(host?"B":"A",g.view(host).winner());
        assertEquals(g.view(host).winner(),g.view(!host).winner());
    }
}
