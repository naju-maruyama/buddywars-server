package com.example.buddywars.websocket;

import java.util.*;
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

    @Test void bothReadyRequiredAndReconnectKeepsChoice() {
        doIt(a,"CREATE"); join(b,l.members.get("a"));
        doIt(a,"READY");
        assertFalse(doIt(a,"ATTACK").isEmpty());
        doIt(a,"UNREADY"); doIt(b,"READY");
        assertFalse(l.snapshot("a",time).room().playing());
        doIt(a,"READY");
        assertEquals("PLAYING",l.snapshot("c",time).friends().get(0).status());
        assertEquals("",doIt(a,"ATTACK"));
        time+=5000;
        l.pause("b",time);
        time+=50000;
        l.tick(time);
        assertFalse(doIt(b,"COUNTER").isEmpty());
        l.resume("b",time);
        assertEquals(25000,l.snapshot("b",time).room().sync().choiceMs());
        assertEquals("",doIt(b,"COUNTER"));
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
