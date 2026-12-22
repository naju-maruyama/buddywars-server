package com.example.buddywars.websocket;

import java.util.List;
import org.junit.jupiter.api.Test;
import static com.example.buddywars.websocket.FinalPhaseTest.*;
import static org.junit.jupiter.api.Assertions.*;

class PlayFeedbackTest {
    private static final MainPhase.Choice LEFT=new MainPhase.Choice(0,false,-1,List.of());
    private static final MainPhase.Choice RIGHT=new MainPhase.Choice(2,false,-1,List.of());
    private static final String BUDDY="BT01/0009";
    @Test void oneActionToEndAndNoDoubleDraw() {
        for(int count=0;count<=3;count++){
            var g=game(deck(),deck());
            for(int i=0;i<count;i++)step(g,true);
            long before=g.version();
            assertEquals("",g.play(true,"END_TURN",-1,null));
            assertEquals(before+1,g.version());
            assertEquals(Opening.Phase.START,g.view(true).phase());
            assertEquals("B",g.view(true).active());
            assertEquals(7,g.view(false).hand().size());
            assertFalse(g.play(true,"END_TURN",-1,null).isEmpty());
            assertEquals(7,g.view(false).hand().size());
        }
    }
    @Test void endEffectsResolveBeforeTurnChange() {
        var g=game(deck("BT01/0029"),deck());
        step(g,true);call(g,true,0,false);
        assertFalse(g.play(true,"END_TURN",-1,null).isEmpty());
        assertEquals("",g.respond(true,0,1));
        pass(g,true);assertFalse(g.view(true).self().monsters().isEmpty());
        pass(g,false);assertTrue(g.view(true).self().monsters().isEmpty());
        assertEquals(1,g.view(true).self().drop().size());
    }
    @Test void buddyFromHandOnlyAndGiftOnce() {
        var g=game(deck(BUDDY,BUDDY,BUDDY),deck());
        step(g,true);
        assertFalse(g.play(true,"CALL_BUDDY",-1,LEFT).isEmpty());
        assertFalse(g.play(true,"CALL_BUDDY",3,LEFT).isEmpty());
        assertEquals("",g.play(true,"CALL",0,LEFT));
        assertEquals("",g.respond(true,-1,1));
        assertEquals(10,g.view(true).self().life());
        assertFalse(g.view(true).self().buddyUsed());
        assertEquals("",g.play(true,"CALL_BUDDY",0,RIGHT));
        assertEquals(11,g.view(true).self().life());
        assertEquals("",g.respond(true,-1,2));
        assertEquals(4,g.view(true).hand().size());
        assertEquals(card(BUDDY),g.view(true).self().buddy());
        assertTrue(g.view(false).opponent().buddyUsed());
        pass(g,true);pass(g,false);step(g,true);
        assertFalse(g.play(true,"CALL_BUDDY",0,new MainPhase.Choice(0,true,-1,List.of())).isEmpty());
        assertEquals(11,g.view(true).self().life());
    }
    @Test void counteredBuddyDoesNotGrantGiftOrSpendIt() {
        var g=game(deck(BUDDY,BUDDY),deck("BT01/0030"));
        step(g,true);
        assertEquals("",g.play(true,"CALL_BUDDY",0,LEFT));
        assertEquals(10,g.view(true).self().life());
        assertEquals(List.of(card(BUDDY)),g.view(false).decision().declared());
        assertTrue(g.view(true).decision().declared().isEmpty());
        assertEquals("",g.respond(false,0,1));
        assertFalse(g.view(true).self().buddyUsed());
        assertEquals(10,g.view(true).self().life());
        assertEquals("",g.play(true,"CALL_BUDDY",0,LEFT));
        assertTrue(g.view(true).self().buddyUsed());
        assertEquals(11,g.view(true).self().life());
    }
    @Test void guardianOnlyInBattleZone() {
        var t=new CardCatalogPlayTest.Table();
        t.combat.flow=t.flow;
        t.a.hand.set(0,card("BT01/0028"));
        t.b.monsters.put("left",unit("BT01/0046"));
        assertFalse(t.flow.mainPlans(t.a).containsKey(0));
        assertEquals("",t.combat.attack(t.b,t.a,false,List.of("left"),"player",0));
        assertFalse(t.flow.waiting());
        int life=t.a.life;
        t.combat.startTurn(t.b);
        t.a.monsters.put("left",unit("BT01/0028"));
        assertEquals("",t.combat.attack(t.b,t.a,false,List.of("left"),"player",10));
        assertEquals(1,t.flow.view(t.a,10).buttons().size());
        t.choose(0);
        assertEquals(life,t.a.life);
        assertEquals(card("BT01/0028"),t.a.hand.get(0));
        assertEquals(List.of(card("BT01/0028")),t.a.drop);
    }
    @Test void onlyDeclaredSpellAndAttackersAppear() {
        var g=game(deck("BT01/0057","BT01/0056"),deck("BT01/0059"));
        step(g,true);
        assertEquals("",g.cast(true,0,ReactionsTest.NONE));
        assertEquals(List.of(card("BT01/0057")),g.view(false).decision().declared());
        assertEquals("",g.respond(false,-1,1));
        var t=new CardCatalogPlayTest.Table();
        t.combat.flow=t.flow;
        t.a.hand.set(0,card("BT01/0024"));
        t.b.monsters.put("left",unit("BT01/0046"));t.b.monsters.put("right",unit("OR01/0002"));
        assertEquals("",t.combat.attack(t.b,t.a,false,List.of("right","left"),"player",0));
        assertEquals(List.of(card("OR01/0002"),card("BT01/0046")),t.flow.view(t.a,0).declared());
    }
    // A が武器で攻撃し B がウェポンブレイカーを使用する。
    private Opening duel(boolean armed){
        var g=game(deck("BT01/0104"),deck("BT01/0040","BT01/0103"));
        step(g,true);assertEquals("",g.play(true,"EQUIP",0,LEFT));pass(g,true);
        if(armed){step(g,false);assertEquals("",g.play(false,"EQUIP",1,LEFT));}
        pass(g,false);step(g,true);step(g,true);
        assertEquals("",g.fight(true,"ATTACK",List.of("item"),"player",100));
        assertEquals("",g.respond(false,0,200));
        assertNull(g.view(true).self().item());
        return g;
    }
    @Test void bothChoicesHiddenUntilRevealAndAllPairings() {
        for(int i=0;i<3;i++)for(int j=0;j<3;j++){
            var g=duel(true);
            var before=g.view(false,210);
            assertTrue(before.decision().duel());
            long rev=g.version();
            assertFalse(g.respond(true,-1,203).isEmpty());
            assertFalse(g.respond(true,3,204).isEmpty());
            assertEquals("",g.respond(true,i,205));
            assertEquals(rev,g.version());
            assertEquals(before,g.view(false,210));
            assertFalse(g.view(true).decision().mine());
            assertFalse(g.respond(true,i,215).isEmpty());
            assertEquals("",g.respond(false,j,220));
            assertEquals(rev+1,g.version());
            assertEquals(i==j,g.view(true).decision()!=null);
            assertEquals(i==j,g.view(true).duelResult().tie());
            assertEquals(g.view(true).duelResult().mine(),g.view(false).duelResult().theirs());
            assertEquals((j+1)%3==i?8:10,g.view(true).self().life());
            assertEquals(10,g.view(false).self().life());
        }
    }
    @Test void tiePauseAndDeadline() {
        var g=duel(true);
        assertEquals("",g.respond(false,1,300));assertEquals("",g.respond(true,1,301));
        assertEquals(2,g.view(false).decision().round());
        assertEquals("",g.respond(false,0,310));
        g.pause(401);assertFalse(g.tick(50000));g.resume(50000);
        assertFalse(g.view(false).decision().mine());assertTrue(g.view(true).decision().mine());
        assertFalse(g.tick(79899));assertTrue(g.tick(79900));
        assertNull(g.view(true).decision());assertEquals(8,g.view(true).self().life());
        assertFalse(g.respond(true,1,80000).isEmpty());
    }
    @Test void noWeaponOrNoInputNoBonus() {
        var g=duel(false);
        assertNull(g.view(true).decision());assertNull(g.view(true).duelResult());
        assertEquals(10,g.view(true).self().life());
        g=duel(true);assertTrue(g.tick(30200));
        assertEquals(10,g.view(true).self().life());
        assertNull(g.view(false).decision());
    }
}
