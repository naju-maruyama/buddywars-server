package com.example.buddywars.websocket;

import com.example.buddywars.websocket.Opening.Piece;
import com.example.buddywars.websocket.Opening.Side;
import com.example.buddywars.websocket.MainPhase.Monster;
import com.example.buddywars.deck.DeckDtos.DeckCardDto;
import com.example.buddywars.deck.DeckService.BattleDeck;
import java.security.SecureRandom;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class CombatTest {
    static final MainPhase RULES = new MainPhase();
    static Piece card(String key) { return new Piece(key,false); }
    static Side side() { return new Side("test",card("BT01/0009"),Collections.nCopies(49,card("BT01/0046"))); }
    static Monster unit(String id, String... soul) {
        return new Monster(card(id),Arrays.stream(soul).map(CombatTest::card).toList());
    }
    final Side a = side(), b = side();
    final List<String> messages = new ArrayList<>();
    final Combat combat = new Combat(RULES,messages::add);
    String attack(String target,String... slots) { return combat.attack(a,b,false,List.of(slots),target,10); }

    @Test void invalidTargetsAndDuplicateSourcesDoNotConsumeAttacks() {
        a.monsters.put("left",unit("BT01/0003"));
        b.monsters.put("center",unit("BT01/0003"));
        assertFalse(attack("center").isEmpty());
        assertFalse(attack("center","left","left").isEmpty());
        assertFalse(attack("right","left").isEmpty());
        assertFalse(attack("center","item").isEmpty());
        assertFalse(attack("player","left").isEmpty());
        assertTrue(a.strikes.isEmpty());
        assertTrue(messages.isEmpty());
        assertEquals("",attack("center","left"));
        assertEquals(8,b.life);
        assertEquals(List.of(card("BT01/0003")),b.drop);
        assertTrue(a.rested.contains("left"));
        assertFalse(attack("player","left").isEmpty());
    }

    @Test void ownCenterBlocksEquipmentAndStandOnNextTurn() {
        a.item=card("BT01/0103");
        a.monsters.put("center",unit("OR01/0002"));
        assertFalse(attack("player","item").isEmpty());
        assertFalse(attack("player","center","item").isEmpty());
        a.monsters.clear();
        assertEquals("",attack("player","item"));
        assertEquals(8,b.life);
        assertFalse(attack("player","item").isEmpty());
        combat.startTurn(b);
        assertTrue(a.rested.contains("item"));
        combat.startTurn(a);
        assertEquals("",attack("player","item"));
        assertEquals(6,b.life);
    }

    @Test void linkSumsPowerButOnlyPiercingMembersDamageCenter() {
        a.monsters.put("left",unit("OR01/0002"));
        a.item=card("BT01/0103");
        b.monsters.put("center",unit("BT01/0047"));
        assertEquals("",attack("center","left","item"));
        assertEquals(9,b.life);
        assertEquals(Set.of("item"),a.rested);
        assertEquals("",attack("player","left"));
        assertEquals(8,b.life);
        assertTrue(a.rested.contains("left"));
        assertFalse(attack("player","left").isEmpty());
    }

    @Test void firstTurnLinkIsOneDeclarationAndLocksAllOtherAttackers() {
        a.monsters.put("left",unit("OR01/0002"));
        a.monsters.put("right",unit("BT01/0046"));
        a.item=card("BT01/0103");
        assertEquals("",combat.attack(a,b,true,List.of("left","right"),"player",10));
        assertEquals(7,b.life);
        assertTrue(combat.view(a,b,true,true,11).ready().isEmpty());
        assertFalse(combat.attack(a,b,true,List.of("item"),"player",12).isEmpty());
        assertFalse(combat.attack(a,b,true,List.of("left"),"player",12).isEmpty());
        assertEquals(7,b.life);
    }

    @Test void failedAttackRestsAndSideKillNeverPierces() {
        a.monsters.put("left",unit("BT01/0003"));
        a.monsters.put("right",unit("BT01/0009"));
        b.monsters.put("left",unit("BT01/0046"));
        assertEquals("",attack("left","right"));
        assertTrue(a.rested.contains("right"));
        assertTrue(b.drop.isEmpty());
        assertEquals("",attack("left","left"));
        assertEquals(10,b.life);
        assertEquals(1,b.drop.size());
    }

    @Test void soulguardSurvivesOneAttackAndBlocksPenetration() {
        a.monsters.put("right",unit("OR01/0003"));
        b.monsters.put("center",unit("PR/0001","BT01/0009"));
        b.rested.add("center");
        assertEquals("",attack("center","right"));
        assertEquals(10,b.life);
        assertEquals(0,b.field(RULES).monsters().get("center").soulCount());
        assertTrue(b.rested.isEmpty());
        assertEquals("",attack("center","right"));
        assertEquals(7,b.life);
        assertEquals(List.of(card("BT01/0009"),card("PR/0001")),b.drop);
    }

    @Test void protectedMonsterAndDamageReduction() {
        a.monsters.put("left",unit("OR01/0001"));
        b.monsters.put("right",unit("OR01/0001","BT01/0009"));
        assertEquals("",attack("right","left"));
        assertTrue(b.drop.isEmpty());
        combat.startTurn(a);
        assertEquals("",attack("player","left"));
        assertEquals(5,b.life);
    }

    @Test void counterattackOnlyTargetsMonsterNotWeaponEvenWhenDefenderDestroyed() {
        a.item=card("BT01/0103");
        a.monsters.put("left",unit("BT01/0009"));
        b.monsters.put("left",unit("BT01/0018"));
        assertEquals("",attack("left","item","left"));
        assertFalse(combat.waiting());
        assertEquals(1,a.drop.size());
        assertNotNull(a.item);
        assertTrue(b.monsters.isEmpty());
    }

    @Test void retaliationTimeoutPausesAndResolvesOnce() {
        a.monsters.put("left",unit("BT01/0046"));
        a.monsters.put("right",unit("BT01/0009"));
        b.monsters.put("left",unit("BT01/0018","BT01/0009"));
        assertEquals("",attack("left","right","left"));
        assertTrue(combat.waiting());
        assertFalse(combat.reply(a,"item"));
        combat.pause(5010);
        assertFalse(combat.expire(a,50000));
        assertEquals(25000,combat.view(a,b,false,false,50000).remainingMs());
        combat.resume(60000);
        assertFalse(combat.expire(a,84999));
        assertTrue(combat.expire(a,85000));
        assertFalse(combat.reply(a,"right"));
        assertFalse(combat.expire(a,90000));
        assertEquals(Set.of("right"),a.monsters.keySet());
        assertEquals(1,a.drop.size());
    }

    private static BattleDeck deck(String buddy,String hand) {
        return new BattleDeck(1L,"test","test",buddy,List.of(new DeckCardDto(buddy,1,0),new DeckCardDto(hand,49,0)));
    }
    private static void step(Opening game, boolean host, String op) {
        assertEquals("",game.play(host,op,-1,null));
    }
    @Test void winnerIsSameForBothSeatsAndBoardStaysLocked() {
        var deck=deck("BT01/0056","BT01/0046");
        var game=new Opening(deck,deck,new SecureRandom(),RULES);
        boolean host=game.view(true).first().equals("A");
        assertFalse(game.fight(host,"ATTACK",List.of("left"),"player",1).isEmpty());
        step(game,host,"NEXT_PHASE");
        for(int i=0;i<3;i++)
            assertEquals("",game.play(host,"CALL",0,new MainPhase.Choice(i,false,-1,List.of())));
        step(game,host,"NEXT_PHASE");
        var slots=List.of("left","center","right");
        assertFalse(game.fight(!host,"ATTACK",slots,"player",1).isEmpty());
        assertEquals("",game.fight(host,"ATTACK",slots,"player",1));
        assertEquals(4,game.view(!host).self().life());
        for (boolean seat : List.of(host,!host)) {
            step(game,seat,"SKIP_TO_END");step(game,seat,"END_TURN");
        }
        step(game,host,"NEXT_PHASE");step(game,host,"NEXT_PHASE");
        assertEquals("",game.fight(host,"ATTACK",slots,"player",2));
        var view=game.view(host);
        assertEquals(0,view.opponent().life());
        assertEquals(view.first(),view.winner());
        assertEquals(view.winner(),game.view(!host).winner());
        assertEquals("FINISHED",game.phaseName());
        assertFalse(game.play(host,"SKIP_TO_END",-1,null).isEmpty());
        assertFalse(game.fight(host,"ATTACK",slots,"player",3).isEmpty());
        assertEquals(view,game.view(host));
    }
}
