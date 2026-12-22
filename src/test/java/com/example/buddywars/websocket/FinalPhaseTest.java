package com.example.buddywars.websocket;

import com.example.buddywars.deck.DeckDtos.DeckCardDto;
import com.example.buddywars.deck.DeckService.BattleDeck;
import com.example.buddywars.websocket.Opening.Piece;
import com.example.buddywars.websocket.Opening.Side;
import com.example.buddywars.websocket.MainPhase.Monster;
import java.security.SecureRandom;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class FinalPhaseTest {
    static final MainPhase rules=new MainPhase();
    static Piece card(String id) { return new Piece(id,false); }
    static Side side() { return new Side("test",card("BT01/0009"),Collections.nCopies(49,card("BT01/0046"))); }
    static Monster unit(String id) { return new Monster(card(id),List.of()); }
    final Side a=side(), b=side();
    final List<String> log=new ArrayList<>();
    final Combat combat=new Combat(rules,log::add);
    String use(String id) {
        a.hand.set(0,card(id));
        return rules.special.use(a,b,0,false,combat,log::add);
    }
    static BattleDeck deck(String... ids) {
        var rows=new ArrayList<DeckCardDto>();
        rows.add(new DeckCardDto("BT01/0009",1,0));
        for (String id:ids) rows.add(new DeckCardDto(id,1,0));
        rows.add(new DeckCardDto("BT01/0046",49-ids.length,0));
        return new BattleDeck(1L,"test","test","BT01/0009",rows);
    }
    static Opening game(BattleDeck first,BattleDeck second) {
        return new Opening(first,second,new SecureRandom() {
            @Override public boolean nextBoolean() { return true; }
            @Override public int nextInt(int bound) { return bound-1; }
        },rules);
    }
    static void step(Opening g,boolean host) { assertEquals("",g.play(host,"NEXT_PHASE",-1,null)); }
    static void pass(Opening g,boolean host) {
        assertEquals("",g.play(host,"SKIP_TO_END",-1,null));
        assertEquals("",g.play(host,"END_TURN",-1,null));
    }
    static void call(Opening g,boolean host,int index,boolean replace) {
        assertEquals("",g.play(host,"CALL",index,new MainPhase.Choice(0,replace,-1,List.of())));
    }

    @Test void soccerNeedsCenterRaceAndFullCostAndCanBeReduced() {
        a.monsters.put("left",unit("BT01/0005"));
        a.monsters.put("center",unit("BT01/0006"));
        assertFalse(use("BT01/0016").isEmpty());
        a.gauge=3;
        a.monsters.put("center",unit("BT01/0003"));
        assertFalse(use("BT01/0016").isEmpty());
        a.monsters.put("center",unit("BT01/0006"));
        assertEquals("",use("BT01/0016"));
        assertEquals(7,b.life);
        assertEquals(0,a.gauge);
        b.monsters.put("left",unit("OR01/0001"));
        a.gauge=3;
        assertEquals("",use("BT01/0016"));
        assertEquals(7,b.life);
    }

    @Test void killerRequiresBothCentersEmptyAndIgnoresReduction() {
        a.gauge=4;
        b.life=5;
        assertFalse(use("TD01/0015").isEmpty());
        b.life=4;
        b.monsters.put("center",unit("OR01/0001"));
        assertFalse(use("TD01/0015").isEmpty());
        b.monsters.put("right",b.monsters.remove("center"));
        a.monsters.put("center",unit("BT01/0003"));
        assertFalse(use("TD01/0015").isEmpty());
        a.monsters.clear();
        assertEquals(4,a.gauge);
        assertEquals("",use("TD01/0015"));
        assertEquals(0,b.life);
        assertEquals(0,a.gauge);
        assertEquals(List.of(card("TD01/0015")),a.drop);
    }

    @Test void weaponNeedsStandingWeaponAndOnlyItMayAttack() {
        a.item=card("TD01/0013");
        assertFalse(use("TD02/0015").isEmpty());
        a.item=card("BT01/0104");
        a.rested.add("item");
        assertFalse(use("TD02/0015").isEmpty());
        a.rested.clear();
        a.monsters.put("center",unit("BT01/0003"));
        assertFalse(use("TD02/0015").isEmpty());
        a.monsters.put("left",a.monsters.remove("center"));
        b.monsters.put("center",unit("BT01/0008"));
        assertEquals("",use("TD02/0015"));
        assertEquals(List.of("item"),combat.view(a,b,true,true,0).ready());
        assertFalse(combat.attack(a,b,true,List.of("left"),"center",0).isEmpty());
        assertEquals("",combat.attack(a,b,true,List.of("item"),"center",0));
        assertEquals(7,b.life);
        assertTrue(b.monsters.isEmpty());
    }

    @Test void chessNeedsFiveDistinctIdsBeforeUseAndNoLink() {
        a.gauge=3;
        a.drop.addAll(Collections.nCopies(5,card("BT01/0068")));
        a.monsters.put("left",unit("BT01/0098"));
        b.life=4;
        assertFalse(use("BT01/0074").isEmpty());
        for (String id:List.of("BT01/0096","BT01/0097","BT01/0070","BT01/0099")) a.drop.add(card(id));
        a.cannotAttack.add("left");
        assertFalse(use("BT01/0074").isEmpty());
        a.cannotAttack.clear();
        a.monsters.put("right",unit("BT01/0069"));
        assertEquals("",use("BT01/0074"));
        assertFalse(combat.attack(a,b,false,List.of("left","right"),"player",1).isEmpty());
        assertEquals("",combat.attack(a,b,false,List.of("right"),"player",1));
        assertFalse(combat.dealtDamage());
        assertEquals(4,b.life);
    }

    @Test void chessWinWithPositiveLifeLocksBothSeats() {
        var g=game(deck("BT01/0098","BT01/0069","BT01/0096","BT01/0068","BT01/0097","BT01/0096","BT01/0074"),deck());
        for (int turn=0;turn<3;turn++) {
            step(g,true);
            if (turn==0) call(g,true,0,false);
            step(g,true);
            assertEquals("",g.fight(true,"ATTACK",List.of("left"),"player",0));
            pass(g,true);
            pass(g,false);
        }
        assertEquals(4,g.view(true).opponent().life());
        assertEquals("",g.play(true,"CHARGE_DRAW",6,null));
        step(g,true);
        for (int i=0;i<5;i++) call(g,true,0,true);
        assertFalse(g.special(true,"FINISH",0,"").isEmpty());
        step(g,true);
        step(g,true);
        assertTrue(g.view(false).specials().isEmpty());
        assertFalse(g.special(false,"FINISH",0,"").isEmpty());
        assertEquals("",g.special(true,"FINISH",0,""));
        long rev=g.version();
        assertFalse(g.play(true,"NEXT_PHASE",-1,null).isEmpty());
        assertFalse(g.special(true,"FINISH",0,"").isEmpty());
        assertFalse(g.fight(true,"ATTACK",List.of("left"),"center",10).isEmpty());
        assertEquals(rev,g.version());
        assertEquals(0,g.view(true).self().gauge());
        assertEquals("",g.fight(true,"ATTACK",List.of("left"),"player",10));
        assertEquals(3,g.view(false).self().life());
        assertEquals("A",g.view(false).winner());
        assertTrue(g.view(true).chessWin() && g.view(false).chessWin());
        assertFalse(g.play(true,"NEXT_PHASE",-1,null).isEmpty());
    }

    @Test void setAndFinishCommandsArePhaseRestrictedAndActivationResets() {
        var g=game(deck("BT01/0067","BT01/0104","TD02/0015"),deck());
        assertFalse(g.special(true,"SET",0,"").isEmpty());
        step(g,true);
        assertFalse(g.special(false,"SET",0,"").isEmpty());
        assertFalse(g.special(true,"SET",2,"").isEmpty());
        assertEquals("",g.special(true,"SET",0,""));
        assertFalse(g.special(false,"ACTIVATE_SET",0,"").isEmpty());
        assertTrue(g.view(false).activations().isEmpty());
        assertEquals("",g.special(true,"ACTIVATE_SET",0,""));
        assertFalse(g.special(true,"ACTIVATE_SET",0,"").isEmpty());
        pass(g,true);
        pass(g,false);
        step(g,true);
        assertEquals("",g.special(true,"ACTIVATE_SET",0,""));
        assertEquals(12,g.view(false).opponent().life());
    }

    @Test void revealRequiresCommitBlocksUnrelatedCommandsAndSurvivesPause() {
        var g=game(deck("BT01/0025","BT01/0067","BT01/0046","BT01/0046","BT01/0046","BT01/0046","BT01/0003"),
                deck("BT01/0046","BT01/0046","BT01/0046"));
        step(g,true);
        assertEquals("",g.special(true,"SET",0,""));
        assertTrue(g.view(false).opponent().sets().get(0).revealed().isEmpty());
        for (int i=0;i<2;i++) {
            pass(g,true);
            step(g,false);
            if (i==0) for (int j=0;j<3;j++)
                assertEquals("",g.play(false,"CALL",0,new MainPhase.Choice(j,false,-1,List.of())));
            step(g,false);
            assertEquals("",g.fight(false,"ATTACK",i==0?List.of("left","center","right"):List.of("left"),"player",1));
            pass(g,false);
            step(g,true);
        }
        assertEquals(2,g.view(true).self().life());
        assertEquals("",g.special(true,"ACTIVATE_SET",0,""));
        g.pause(10); g.resume(20);
        assertEquals(3,g.view(false).opponent().sets().get(0).revealed().size());
        assertTrue(g.view(false).soulOptions().isEmpty());
        assertEquals(1,g.view(true).soulOptions().size());
        assertFalse(g.play(true,"SKIP_TO_END",-1,null).isEmpty());
        assertFalse(g.special(true,"SET",0,"").isEmpty());
        assertFalse(g.special(false,"RESOLVE_SOUL",0,"center").isEmpty());
        assertEquals("",g.special(true,"RESOLVE_SOUL",0,"center"));
        assertTrue(g.view(true).self().sets().isEmpty());
        assertEquals(card("BT01/0003"),g.view(false).opponent().monsters().get("center").card());
        step(g,true);
    }
}
