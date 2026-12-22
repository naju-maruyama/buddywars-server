package com.example.buddywars.websocket;

import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static com.example.buddywars.websocket.FinalPhaseTest.*;

class ReactionsTest {
    static final SpellPhase.Choice NONE=new SpellPhase.Choice(-1,List.of(),List.of());
    final CardCatalogPlayTest.Table table=new CardCatalogPlayTest.Table();
    final Opening.Side a=table.a, b=table.b;
    final Reactions flow=table.flow;
    final Combat combat=table.combat;
    ReactionsTest(){combat.flow=flow;}
    void put(String id){a.monsters.put("left",unit(id));flow.onCall(a,"left",a.at("left"));}
    void take(int i){table.choose(i);}
    void attack(){assertEquals("",combat.attack(b,a,false,List.of("left"),"player",100));}

    @Test void actorOnlyLockedAndOneAnswer() {
        var g=game(deck(),deck("BT01/0030"));
        g.tick(1000);step(g,true);call(g,true,0,false);
        assertTrue(g.view(true).decision().buttons().isEmpty());
        assertEquals("",g.view(true).decision().message());
        assertEquals(1,g.view(false).decision().buttons().size());
        assertTrue(g.view(true).self().monsters().isEmpty());
        long rev=g.version();
        assertFalse(g.respond(true,-1,1010).isEmpty());
        assertFalse(g.respond(false,1,1020).isEmpty());
        assertFalse(g.play(true,"SKIP_TO_END",-1,null).isEmpty());
        assertEquals(rev,g.version());
        assertEquals("",g.respond(false,0,1030));
        assertFalse(g.respond(false,0,1040).isEmpty());
        assertEquals(1,g.view(true).self().drop().size());
        assertEquals(0,g.view(false).self().gauge());
        assertTrue(g.view(true).self().monsters().isEmpty());
    }
    @Test void pauseResumeDeadlineAndLatePacket() {
        var g=game(deck(),deck("BT01/0088"));
        step(g,true);call(g,true,0,false);assertNull(g.view(true).decision());
        step(g,true);
        assertEquals("",g.fight(true,"ATTACK",List.of("left"),"player",1000));
        assertEquals(30000,g.view(false,1000).decision().remainingMs());
        g.pause(4000);
        assertFalse(g.tick(80000));
        assertEquals(27000,g.view(false,80000).decision().remainingMs());
        g.resume(80000);
        assertFalse(g.tick(106999));
        assertFalse(g.respond(false,0,107000).isEmpty());
        assertNull(g.view(false).decision());
        assertTrue(g.view(false).self().life()<10);
        assertEquals(6,g.view(false).hand().size());
    }
    @Test void targetAndBackDoNotExtendDeadline() {
        var g=game(deck(),deck("BT01/0015"));
        step(g,true);call(g,true,0,false);step(g,true);
        assertEquals("",g.fight(true,"ATTACK",List.of("left"),"player",1000));
        assertEquals("",g.respond(false,0,5000));
        assertEquals("",g.respond(false,-1,9000));
        assertEquals(22000,g.view(false,9000).decision().remainingMs());
        assertEquals("",g.respond(false,0,10000));
        assertTrue(g.tick(31000));
        assertNull(g.view(false).decision());
        assertEquals(1,g.view(true).self().monsters().size());
    }
    @Test void nestedNegatePaysBothCosts() {
        var g=game(deck("BT01/0059"),deck("BT01/0030"));
        step(g,true);call(g,true,1,false);
        assertEquals("",g.respond(false,0,1));
        assertEquals("",g.respond(true,0,2));
        assertNull(g.view(true).decision());
        assertEquals(1,g.view(true).self().monsters().size());
        for(boolean host:List.of(true,false)){
            assertEquals(0,g.view(host).self().gauge());
            assertEquals(1,g.view(host).self().drop().size());
        }
    }
    @Test void negateSetAndNormalSpell() {
        for(String id:List.of("BT01/0057","BT01/0067")){
            var g=game(deck(id),deck("BT01/0059"));
            step(g,true);
            assertEquals("",id.endsWith("67")?g.special(true,"SET",0,""):g.cast(true,0,NONE));
            assertEquals("",g.respond(false,0,12));
            assertEquals(10,g.view(false).self().life());
            assertTrue(g.view(true).self().sets().isEmpty());
            assertEquals(List.of(card(id)),g.view(true).self().drop());
        }
    }
    @Test void luminaCostsThreeAndOnlySpecialSummonReturns() {
        var g=game(deck("OR01/0002","PR/0014"),deck());
        step(g,true);assertEquals("",g.cast(true,1,NONE));
        call(g,true,0,false);
        assertEquals(3,g.view(true).self().gauge());
        assertEquals("",g.respond(true,1,1));
        assertEquals(0,g.view(true).self().gauge());
        assertEquals(3,g.view(true).self().size());
        assertEquals(card("OR01/0003"),g.view(true).self().monsters().get("center").card());
        assertEquals("",g.play(true,"SKIP_TO_END",-1,null));
        assertTrue(g.view(true).hand().contains(card("OR01/0003")));
        assertEquals(1,g.view(true).self().monsters().size());
        put("OR01/0002");assertFalse(flow.waiting());
        a.gauge=3;put("OR01/0002");take(1);
        a.monsters.put("center",unit("OR01/0003"));
        flow.end(a);assertNotNull(a.at("center"));
    }
    @Test void luminaDeclineAndSizeCheck() {
        a.gauge=3;a.monsters.put("right",unit("BT01/0046"));
        put("OR01/0002");
        assertEquals(1,flow.view(a,0).buttons().size());
        take(-1);
        assertEquals(3,a.gauge);assertEquals(1,rules.total(a));
    }
    @Test void emilyOnlyWhenDestroyed() {
        a.hand.set(0,card("OR01/0001"));put("BT01/0056");
        flow.remove(flow.field(a).get(0),true);flow.drain();assertFalse(flow.waiting());
        put("BT01/0056");combat.destroy(a,"left");flow.drain();take(1);
        assertEquals(card("OR01/0001"),a.at("center"));
        assertEquals(2,a.gauge);assertFalse(combat.destroy(a,"center"));
        assertFalse(flow.waiting());
    }
    @Test void vargaleonUsesEachAbilityOnce() {
        put("OR01/0005");
        assertTrue(flow.activate(a,"left"));take(0);
        assertEquals(8,a.hand.size());assertFalse(flow.activate(a,"left"));
        b.monsters.put("left",unit("BT01/0046"));
        flow.declareCall(b,card("BT01/0046"),"right",()->b.monsters.put("right",unit("BT01/0046")));
        take(0);take(0);take(0);
        assertNull(b.at("left"));assertNotNull(b.at("right"));
        assertEquals(7,a.hand.size());assertFalse(flow.waiting());
        a.resetTurn();assertTrue(flow.activate(a,"left"));
    }
    @Test void hitAndDrawAndHeal() {
        put("BT01/0013");take(0);assertEquals(7,a.hand.size());assertEquals(1,a.gauge);
        put("BT01/0014");
        assertEquals("",combat.attack(a,b,false,List.of("left"),"player",1));flow.drain();take(0);
        assertEquals(8,a.hand.size());assertEquals(0,a.gauge);
        flow.hit(a,card("BT01/0011"));assertEquals(1,a.gauge);
        put("BT01/0038");take(0);assertEquals(11,a.life);assertEquals(0,a.gauge);
    }
    @Test void expiryAndFreeSet(){
        put("BT01/0029");take(0);assertEquals(3,a.gauge);
        flow.end(a);assertNotNull(a.at("left"));flow.end(b);assertNull(a.at("left"));
        a.hand.set(0,card("BT01/0051"));put("BT01/0027");take(0);
        assertEquals(1,a.sets.size());assertEquals(3,a.gauge);
        b.hand.set(0,card("BT01/0015"));
        assertFalse(flow.quick(b,0));
    }
    @Test void moveAndGuardAreNotOfferedAgain(){
        b.monsters.put("left",unit("BT01/0046"));
        put("BT01/0068");attack();take(0);assertNull(a.at("left"));assertEquals(10,a.life);
        combat.startTurn(b);put("BT01/0028");attack();take(0);
        assertEquals(10,a.life);assertNull(a.at("left"));
    }
    @Test void noSingleShieldForLinkAndNoEmptyShieldWithCenter(){
        a.hand.set(0,card("BT01/0088"));a.hand.set(1,card("BT01/0024"));
        a.monsters.put("center",unit("BT01/0046"));
        b.monsters.put("left",unit("BT01/0046"));b.monsters.put("center",unit("BT01/0046"));
        assertEquals("",combat.attack(b,a,false,List.of("left","center"),"center",0));
        assertFalse(flow.waiting());
    }
    @Test void itemActivationAndBoostExpire(){
        a.item=card("BT01/0061");put("BT01/0046");
        assertTrue(flow.activate(a,"item"));take(0);
        assertEquals(9,b.life);assertEquals(7000,combat.stats(a,"left").power());
        assertFalse(flow.activate(a,"item"));a.resetTurn();
        assertEquals(4000,combat.stats(a,"left").power());
    }
    @Test void cerberusSoulAndFire(){
        put("TD02/0003");a.monsters.put("right",unit("BT01/0092"));
        assertTrue(flow.activate(a,"left"));take(0);
        assertEquals(1,a.monsters.get("left").soul().size());
        b.monsters.put("left",unit("BT01/0046"));assertTrue(flow.activate(a,"left"));take(0);
        assertTrue(b.monsters.isEmpty());assertTrue(a.monsters.get("left").soul().isEmpty());
    }
    @Test void hachiDuringAnAttackMayInterceptInCenter() {
        a.life=3;
        a.sets.add(new SpecialCards.Placed(card("BT01/0025"),List.of(card("BT01/0002"),card("BT01/0057"))));
        b.monsters.put("left",unit("BT01/0046"));
        attack();take(0);
        assertEquals(2,a.field(rules).sets().get(0).revealed().size());
        take(1);
        assertTrue(a.sets.isEmpty());assertEquals(0,a.gauge);
        assertEquals(card("BT01/0002"),a.at("center"));assertEquals(3,a.life);
        assertFalse(flow.waiting());
    }
    @Test void overlayOnlyWhenMatchingTagExists() {
        put("BT01/0105");assertFalse(flow.activate(a,"left"));assertEquals(2,a.gauge);
        // 現行データに該当種族なし。テスト専用カタログで候補がある場合も確認。
        var custom=new MainPhase();
        var testCard=card("BT01/0056");
        com.fasterxml.jackson.databind.node.ObjectNode row=custom.special.data(testCard).deepCopy();
        row.withArray("race").add("ジャックナイフ");
        custom.special.register(row);
        a.pile.addFirst(testCard);
        var demo=new Reactions(a,b,custom,new Combat(custom,table.log::add),table.log::add,new java.security.SecureRandom());
        assertTrue(demo.activate(a,"left"));assertTrue(demo.answer(a,0));demo.drain();
        assertSame(testCard,a.at("left"));assertEquals(0,a.gauge);
        assertEquals(List.of(card("BT01/0105")),a.monsters.get("left").soul());
    }
    @Test void revealForChargeAndDestroyAfterDiscard() {
        put("BT01/0009");take(0);
        assertEquals(3,a.gauge);assertEquals(6,a.hand.size());
        b.monsters.put("left",unit("BT01/0046"));
        put("BT01/0006");take(0);take(1);
        assertTrue(b.monsters.isEmpty());assertEquals(5,a.hand.size());
        assertEquals(1,a.drop.size());
    }
    @Test void gloveMayBoostOnlyOnceAndChargesOnHit() {
        a.item=card("BT01/0011");
        assertEquals("",combat.attack(a,b,false,List.of("item"),"player",0));
        take(0);
        assertFalse(flow.waiting());assertEquals(2,a.gauge);
        assertEquals(2000,a.mod(a.item).power());assertTrue(b.life<10);
        assertFalse(flow.activate(a,"item"));
    }
    @Test void chargeAndDrawDeclineAndDeckOut() {
        put("BT01/0013");take(-1);
        assertEquals(2,a.gauge);assertEquals(6,a.hand.size());
        a.pile.clear();a.pile.add(card("BT01/0046"));
        b.monsters.put("left",unit("BT01/0046"));
        put("BT01/0004");flow.drain();
        assertFalse(flow.alive());assertFalse(flow.waiting());
        assertEquals(3,b.drop.size());assertEquals(1,a.drop.size());
    }
    @Test void returningAttackerCancelsOnlyThisAttack() {
        b.monsters.put("left",unit("BT01/0046"));
        a.hand.set(0,card("BT01/0015"));attack();take(0);take(0);
        assertEquals(10,a.life);assertEquals(7,b.hand.size());
        assertTrue(b.monsters.isEmpty());assertNotNull(combat.view(a,b,false,false,0).last());
    }

    @Test void ownAttackDoesNotOfferWaterAgainstMyLuminaAfterDefenderPasses() {
        b.monsters.put("left",unit("OR01/0002"));
        b.monsters.put("right",unit("OR01/0003"));
        b.hand.set(0,card("BT01/0015"));
        a.item=card("BT01/0011");
        assertEquals("",combat.attack(b,a,false,List.of("right"),"player",100));
        assertTrue(flow.view(a,100).mine());
        assertFalse(flow.view(b,100).mine());
        take(-1);
        assertNull(flow.view(b,100));
        assertEquals(7,a.life);
        assertTrue(b.hand.contains(card("BT01/0015")));
    }

    @Test void noAttackerPromptAfterPassTimeoutOrWhenDefenderHasNoChoice() {
        for(boolean shield:List.of(true,false)){
            var g=game(deck("BT01/0015","BT01/0020"),shield?deck("BT01/0088"):deck());
            step(g,true);call(g,true,2,false);step(g,true);
            assertEquals("",g.fight(true,"ATTACK",List.of("left"),"player",100));
            if(shield)assertTrue(g.tick(30100));
            assertNull(g.view(true).decision());
            assertTrue(g.view(false).self().life()<10);
            assertFalse(g.respond(true,0,30101).isEmpty());
        }
    }

    @Test void attackerMayStillCounterAnActualShieldSpell() {
        var g=game(deck("BT01/0059"),deck("BT01/0088"));
        step(g,true);call(g,true,1,false);step(g,true);
        assertEquals("",g.fight(true,"ATTACK",List.of("left"),"player",100));
        assertEquals("",g.respond(false,0,200));
        assertTrue(g.view(true).decision().mine());
        assertTrue(g.view(true).decision().message().contains("音村シールド"));
        assertEquals("",g.respond(true,0,300));
        assertNull(g.view(true).decision());
        assertTrue(g.view(false).self().life()<10);
        assertEquals(0,g.view(true).self().gauge());
    }

    @Test void attackOffersBattleBuffsButNotGeneralCounters() {
        b.monsters.put("left",unit("BT01/0046"));
        b.hand.set(0,card("BT01/0015"));
        b.hand.set(1,card("BT01/0023"));
        b.hand.set(2,card("BT01/0102"));
        attack();
        var buttons=flow.view(b,100).buttons();
        assertEquals(2,buttons.size());
        assertTrue(buttons.get(0).label().contains("エンハンスライザ"));
        assertTrue(buttons.get(1).label().contains("正義の鉄拳"));
        assertTrue(flow.answer(b,-1));
        assertFalse(flow.waiting());
    }
}
