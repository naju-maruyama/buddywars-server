package com.example.buddywars.websocket;

import com.example.buddywars.websocket.Opening.Piece;
import com.example.buddywars.websocket.Opening.Side;
import com.example.buddywars.websocket.MainPhase.Monster;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class SetMagicTest {
    static final MainPhase rules = new MainPhase();
    static final SpecialCards effects = rules.special;
    static Piece card(String id) { return new Piece(id,false); }
    static Side side() { return new Side("test",card("BT01/0009"),Collections.nCopies(49,card("BT01/0046"))); }
    static Monster unit(String id) { return new Monster(card(id),List.of()); }
    final Side a=side(), b=side();
    final List<String> log=new ArrayList<>();
    final Combat combat=new Combat(rules,log::add);
    void set(Side s,String id) {
        s.hand.set(0,card(id));
        assertEquals("",effects.use(s,s==a?b:a,0,true,combat,log::add));
    }
    String activate(int index,String target) { return effects.activate(a,index,target,log::add); }

    @Test void duplicateAurasAndRaceAuraAffectBattleAndViewsOnce() {
        a.gauge=5;
        set(a,"BT01/0073");
        set(a,"BT01/0073");
        set(a,"BT01/0060");
        a.monsters.put("left",unit("BT01/0029"));
        a.monsters.put("right",unit("BT01/0009"));
        assertEquals(2000,a.field(rules).monsters().get("left").powerBonus());
        assertEquals(1000,a.field(rules).monsters().get("right").powerBonus());
        b.monsters.put("center",unit("BT01/0013"));
        assertEquals("",combat.attack(a,b,false,List.of("left"),"center",1));
        assertTrue(b.monsters.isEmpty());
        assertTrue(a.drop.isEmpty());
        assertEquals(3,a.sets.size());
    }

    @Test void setCostIsDiscountedAndReturnUsesRaceAndOncePerId() {
        a.monsters.put("center",unit("BT01/0005"));
        a.monsters.put("left",new Monster(card("BT01/0006"),List.of(card("BT01/0013"))));
        a.monsters.put("right",unit("BT01/0009"));
        set(a,"BT01/0060");
        set(a,"BT01/0060");
        assertEquals(2,a.gauge);
        assertFalse(activate(0,"right").isEmpty());
        assertEquals(2,a.gauge);
        assertEquals("",activate(1,"left"));
        assertEquals(1,a.gauge);
        assertFalse(a.monsters.containsKey("left"));
        assertEquals(List.of(card("BT01/0013")),a.drop);
        assertEquals(card("BT01/0006"),a.hand.get(4));
        a.monsters.put("left",unit("BT01/0006"));
        assertFalse(activate(0,"left").isEmpty());
    }

    @Test void sleepDoesNotHealWithInvalidTargetOrInsufficientGauge() {
        set(a,"BT01/0067");
        a.gauge=0;
        assertFalse(activate(0,"").isEmpty());
        a.gauge=2;
        assertFalse(activate(0,"left").isEmpty());
        assertEquals(10,a.life);
        assertEquals("",activate(0,""));
        assertFalse(activate(0,"").isEmpty());
        assertEquals(11,a.life);
        assertEquals(1,a.gauge);
    }

    @Test void hiddenSoulIsRevealedOnlyAfterCommitAndCallChecksCostAndSize() throws Exception {
        a.pile.addFirst(card("BT01/0057"));
        a.pile.addFirst(card("BT01/0001"));
        a.pile.addFirst(card("BT01/0002"));
        set(a,"BT01/0025");
        String json=new ObjectMapper().writeValueAsString(a.field(rules));
        assertFalse(json.contains("BT01/0057") || json.contains("BT01/0001") || json.contains("BT01/0002"));
        assertEquals(3,a.field(rules).sets().get(0).soulCount());
        assertTrue(effects.options(a).isEmpty());
        a.life=4;
        assertFalse(activate(0,"").isEmpty());
        a.life=3;
        a.monsters.put("center",unit("BT01/0003"));
        assertEquals("",activate(0,""));
        assertEquals(3,a.field(rules).sets().get(0).revealed().size());
        assertEquals(List.of(new SpecialCards.SoulOption(0,List.of("center"))),effects.options(a));
        assertFalse(effects.resolve(a,1,"center",log::add).isEmpty());
        assertFalse(effects.resolve(a,0,"left",log::add).isEmpty());
        assertFalse(effects.resolve(a,2,"center",log::add).isEmpty());
        assertEquals(2,a.gauge);
        assertEquals("",effects.resolve(a,0,"center",log::add));
        assertEquals(0,a.gauge);
        assertEquals(card("BT01/0002"),a.monsters.get("center").card());
        assertEquals(4,a.drop.size());
        assertEquals(5,a.hand.size());
        assertTrue(a.sets.isEmpty());
        assertFalse(effects.resolve(a,0,"center",log::add).isEmpty());
    }

    @Test void soulCallPaysAdditionalDeckCostAndMayBeDeclined() {
        a.gauge=3;
        a.life=3;
        a.pile.addFirst(card("BT01/0001"));
        set(a,"BT01/0025");
        assertEquals("",activate(0,""));
        assertEquals("",effects.resolve(a,0,"left",log::add));
        assertEquals(1,a.monsters.get("left").soul().size());
        assertEquals(40,a.pile.size());
        assertEquals(0,a.gauge);
        set(a,"BT01/0025");
        assertEquals("",activate(0,""));
        assertTrue(effects.options(a).isEmpty());
        assertEquals("",effects.resolve(a,-1,"",log::add));
        assertEquals(7,a.drop.size());
    }

    @Test void coffinChecksOnlyItsSoulsAndConsumesOneCopyOnLethalDamage() {
        a.pile.addFirst(card("BT01/0057"));
        set(a,"BT01/0032");
        combat.damage(a,9);
        assertEquals(1,a.life);
        assertEquals(1,a.sets.size());
        combat.damage(a,1);
        assertEquals(2,a.life);
        assertEquals(6,a.hand.size());
        assertEquals(41,a.pile.size());
        assertEquals(3,a.drop.size());
        assertTrue(a.sets.isEmpty());
        a.gauge=2;
        set(a,"BT01/0032");
        combat.damage(a,3);
        assertEquals(0,a.life);
        assertEquals(5,a.hand.size());
        assertTrue(a.sets.isEmpty());
    }

    @Test void taxAndExtraDamageRequireLinkAndAnActualDestruction() {
        set(a,"BT01/0051");
        set(b,"BT01/0066");
        b.hand.set(0,card("BT01/0066"));
        assertFalse(effects.use(b,a,0,true,combat,log::add).isEmpty());
        assertEquals(1,b.gauge);
        a.gauge=2;
        a.monsters.put("left",unit("BT01/0003"));
        a.monsters.put("right",unit("BT01/0046"));
        b.monsters.put("center",new Monster(card("BT01/0018"),List.of(card("BT01/0009"))));
        var pair=List.of("left","right");
        assertEquals(2,combat.view(a,b,true,false,0).linkTax().get("center"));
        assertFalse(combat.attack(a,b,false,pair,"center",1,null).isEmpty());
        assertTrue(a.rested.isEmpty());
        assertEquals("",combat.attack(a,b,false,pair,"center",1,false));
        assertEquals(2,a.gauge);
        assertEquals(2,a.rested.size());
        assertEquals(1,b.monsters.get("center").soul().size());
        combat.startTurn(a);
        assertEquals("",combat.attack(a,b,false,pair,"center",2,true));
        assertEquals(0,a.gauge);
        assertTrue(b.monsters.get("center").soul().isEmpty());
        assertTrue(combat.reply(a,"right"));
        a.monsters.put("right",unit("BT01/0046"));
        assertEquals(10,b.life);
        combat.startTurn(a);
        a.gauge=2;
        assertEquals("",combat.attack(a,b,false,pair,"center",3,true));
        assertEquals(7,b.life);
        assertTrue(b.monsters.isEmpty());
    }
}
