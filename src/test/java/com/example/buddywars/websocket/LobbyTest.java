package com.example.buddywars.websocket;

import java.util.*;
import com.example.buddywars.deck.DeckDtos.DeckCardDto;
import com.example.buddywars.deck.DeckService.BattleDeck;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static com.example.buddywars.websocket.LobbyDirectory.*;

class LobbyTest {
    private final Lobby l = new Lobby();
    private final Account a = account("a",true,"b","c");
    private final Account b = account("b",true,"a");
    private final Account c = account("c",true,"a");
    private final Account d = account("d",false);
    private long time = 100;
    static Card card(String name) { return new Card("player-"+name,null,"beginner"); }
    Account account(String name,boolean visible,String... friends) {
        Map<String,Card> people = new LinkedHashMap<>();
        for (String friend : friends) people.put(friend,card(friend));
        Account result = new Account(name,card(name),visible,people,Set.of());
        l.update(result);
        return result;
    }
    Lobby.Action command(Account p,String op,String target,String invite,int index) {
        var r = l.snapshot(p.id(),time).room();
        return new Lobby.Action(op,r==null?"":r.sync().id(),r==null?0:r.sync().revision(),target,invite,index);
    }
    String doIt(Account p,String op) {
        return l.act(p,command(p,op,"","",-1),null,"",time);
    }
    String invite(Account from,Account to) {
        return l.act(from,command(from,"INVITE",to.id(),"",-1),null,"",time);
    }
    String answer(Account p,String op,String token) {
        return l.act(p,command(p,op,"",token,-1),null,"",time);
    }
    String join(Account p, Lobby.Room r) {
        return l.act(p,command(p,"JOIN","","",-1),r,"",time);
    }
    String chat(Account p,int index) {
        return l.act(p,command(p,"CHAT","","",index),null,"",time);
    }

    @Test void onlyInvitedAccountCanUseReservedSlot() {
        assertEquals("",l.act(a,command(a,"CREATE","","",-1),null,"not-disclosed",time));
        assertTrue(l.members.get("a").match.code().matches("[0-9]{6}"));
        assertFalse(l.snapshot("a",time).toString().contains("not-disclosed"));
        assertEquals("",invite(a,b));
        var token=l.inbox.get("b").id();
        assertFalse(join(c,l.members.get("a")).isEmpty());
        assertFalse(answer(c,"ACCEPT",token).isEmpty());
        assertFalse(answer(b,"ACCEPT","wrong").isEmpty());
        assertEquals("",answer(b,"ACCEPT",token));
        assertTrue(l.inbox.isEmpty());
        assertSame(l.members.get("a"),l.members.get("b"));
        assertFalse(join(c,l.members.get("a")).isEmpty());
    }

    @Test void declineCancelAndExpiry() {
        assertEquals("",invite(a,b));
        String token=l.inbox.get("b").id();
        assertEquals("",answer(b,"DECLINE",token));
        assertTrue(l.inbox.isEmpty());
        time+=4000;
        assertEquals("",invite(a,b));
        assertFalse(answer(b,"ACCEPT",token).isEmpty());
        assertEquals("",l.act(a,command(a,"CANCEL","b","",-1),null,"",time));
        assertTrue(l.inbox.isEmpty());
        time+=4000;
        assertEquals("",invite(a,c));
        time+=Lobby.OFFER_MS;
        assertTrue(l.tick(time));
        assertTrue(l.inbox.isEmpty());
        assertTrue(l.members.get("a").open());
    }

    @Test void blockAndNonFriends() {
        assertFalse(invite(c,b).isEmpty());
        assertFalse(invite(a,d).isEmpty());
        assertEquals("",invite(a,b));
        String token=l.inbox.get("b").id();
        var blocked = new Account("b",b.card(),true,Map.of(),Set.of("a"));
        l.update(blocked);
        assertFalse(answer(blocked,"ACCEPT",token).isEmpty());
        assertFalse(join(blocked,l.members.get("a")).isEmpty());
        assertTrue(l.inbox.isEmpty());
        assertEquals("OFFLINE",l.snapshot("a",time).friends().get(0).status());
    }

    @Test void concurrentRoomsAndChatBoundaries() {
        assertEquals("",doIt(a,"CREATE"));
        assertEquals("",doIt(c,"CREATE"));
        assertEquals(2,l.codes.size());
        assertEquals("",join(b,l.members.get("a")));
        assertEquals("",join(d,l.members.get("c")));
        assertEquals("非公開プレイヤー",l.snapshot("c",time).room().other().name());
        assertFalse(chat(b,999).isEmpty());
        assertEquals("",chat(b,0));
        assertFalse(chat(b,1).isEmpty());
        assertEquals(1,l.snapshot("a",time).room().chat().size());
        assertTrue(l.snapshot("c",time).room().chat().isEmpty());
        for(int i=0;i<25;i++) { time+=1000; assertEquals("",chat(b,1)); }
        assertEquals(20,l.snapshot("b",time).room().chat().size());
        assertEquals("",doIt(b,"LEAVE"));
        assertEquals(1,l.codes.size());
        assertNull(l.snapshot("a",time).room());
        assertNotNull(l.snapshot("d",time).room());
    }

    private BattleDeck deck(String key) {
        var cards = new ArrayList<DeckCardDto>();
        cards.add(new DeckCardDto(key+"buddy",1,1));
        for (int i=0;i<13;i++) cards.add(new DeckCardDto(key+"private"+i,i==12?1:4,0));
        return new BattleDeck(12L,key+"deck",key+"world",key+"buddy",cards);
    }
    private String ready(Account p) {
        return l.act(p,command(p,"READY","","",-1),null,"",time,deck(p.id()));
    }
    private void pair() {
        doIt(a,"CREATE"); join(b,l.members.get("a"));
    }

    @Test void bothValidatedDecksRequiredAndCancelReleasesSelection() {
        pair();
        assertFalse(doIt(a,"READY").isEmpty());
        assertEquals("",ready(a));
        assertFalse(ready(a).isEmpty());
        assertNull(l.snapshot("b",time).room().selected());
        assertNull(l.snapshot("a",time,false).room().selected());
        assertEquals("adeck",l.snapshot("a",time).room().selected().name());
        assertFalse(l.snapshot("b",time).toString().contains("abuddy"));
        assertEquals("",doIt(a,"UNREADY"));
        assertEquals("",ready(b));
        assertFalse(l.snapshot("a",time).room().playing());
        assertEquals("",ready(a));
        assertEquals("PLAYING",l.snapshot("c",time).friends().get(0).status());
        assertFalse(doIt(b,"UNREADY").isEmpty());
        assertFalse(doIt(a,"ATTACK").isEmpty());
    }

    @Test void noOpponentHandPileOrDeckNamesOnWire() throws Exception {
        pair(); ready(b); ready(a);
        var x=l.snapshot("a",time).room().board();
        var y=l.snapshot("b",time).room().board();
        assertEquals(x.first(),y.first());
        assertTrue(Set.of("A","B").contains(x.first()));
        assertEquals(x.self(),y.opponent());
        assertEquals(y.self(),x.opponent());
        assertEquals(new Opening.Piece("abuddy",true),x.self().buddy());
        assertEquals(10,x.self().life());
        assertEquals(2,x.self().gauge());
        assertEquals(43,x.self().deckCount());
        assertEquals(6,x.hand().size());
        assertEquals(6,x.opponent().handCount());
        assertTrue(x.hand().stream().allMatch(c->c.id().startsWith("aprivate")));
        assertTrue(y.hand().stream().allMatch(c->c.id().startsWith("bprivate")));
        for (String id:List.of("a","b")) {
            var data=new ObjectMapper().writeValueAsString(l.snapshot(id,time));
            assertFalse(data.contains(id.equals("a")?"bprivate":"aprivate"));
            assertFalse(data.contains("adeck") || data.contains("bdeck") || data.contains("pile"));
            assertNull(l.snapshot(id,time,false).room().board());
        }
        assertNull(l.snapshot("c",time).room());
    }

    @Test void pauseRestoresIdenticalOpeningAndExpires() {
        pair(); ready(a);
        var stale = command(b,"READY","","",-1);
        l.pause("a",time); l.resume("a",time+100);
        time+=200;
        assertFalse(l.act(b,stale,null,"",time,deck("b")).isEmpty());
        assertEquals("",ready(b));
        var before=l.snapshot("b",time).room().board();
        assertNotNull(before);
        l.pause("b",time); time+=50000; l.tick(time);
        assertEquals("PAUSED",l.snapshot("a",time).room().sync().phase());
        l.resume("b",time);
        assertEquals(before,l.snapshot("b",time).room().board());
        l.pause("a",time);
        time+=ProbeRoom.GRACE_MS;
        assertTrue(l.tick(time));
        assertTrue(l.members.isEmpty());
    }

    @Test void oldRoomActionsRejected() {
        doIt(a,"CREATE");
        var previous=l.members.get("a");
        var leave=command(a,"LEAVE","","",-1);
        doIt(a,"LEAVE");
        doIt(a,"CREATE");
        assertFalse(l.act(a,leave,null,"",time).isEmpty());
        assertFalse(join(b,previous).isEmpty());
        assertEquals(1,l.codes.size());
    }
}
