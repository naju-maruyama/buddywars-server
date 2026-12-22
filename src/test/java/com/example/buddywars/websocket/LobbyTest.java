package com.example.buddywars.websocket;

import java.util.*;
import com.example.buddywars.deck.DeckDtos.DeckCardDto;
import com.example.buddywars.deck.DeckService.BattleDeck;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static com.example.buddywars.websocket.LobbyDirectory.*;

class LobbyTest {
    private final List<MatchWriter.Job> saves=new ArrayList<>();
    private final Lobby l = new Lobby(saves::add);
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
        return new Lobby.Action(op,r==null?"":r.sync().id(),r==null?0:r.sync().revision(),target,invite,index,-1);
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
        assertEquals(44,x.self().deckCount());
        assertEquals(6,x.hand().size());
        assertEquals(6,x.opponent().handCount());
        assertTrue(x.hand().stream().allMatch(c->c.id().startsWith("aprivate") || c.equals(x.self().buddy())));
        assertTrue(y.hand().stream().allMatch(c->c.id().startsWith("bprivate") || c.equals(y.self().buddy())));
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
        assertEquals("FINISHED",l.snapshot("b",time).room().sync().phase());
        assertEquals("DISCONNECT",l.snapshot("b",time).room().sync().endReason());
        assertEquals("B",l.snapshot("b",time).room().board().winner());
        assertTrue(l.tick(time+Lobby.RESULT_MS));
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

    private Opening.View board(Account p) { return l.snapshot(p.id(),time).room().board(); }
    private Account start() {
        pair(); ready(a); ready(b);
        return board(a).first().equals("A") ? a : b;
    }
    private Account other(Account p) { return p == a ? b : a; }
    private Lobby.Action charge(Account p,int pos) {
        var sync = l.snapshot(p.id(),time).room().sync();
        return new Lobby.Action("CHARGE_DRAW",sync.id(),sync.revision(),"","",-1,pos);
    }
    private String send(Account p, Lobby.Action action) { return l.act(p,action,null,"",time); }
    private void pass(Account p) {
        assertEquals("",doIt(p,"END_TURN"));
    }

    @Test void phasesAndAutomaticDraw() {
        Account first=start(), second=other(first);
        assertEquals(6,board(first).hand().size());
        assertFalse(board(first).canCharge());
        assertFalse(send(first,charge(first,0)).isEmpty());
        assertFalse(doIt(first,"DRAW").isEmpty());
        for (var phase:List.of(Opening.Phase.START, Opening.Phase.MAIN, Opening.Phase.ATTACK, Opening.Phase.FINAL)) {
            assertEquals(phase,board(first).phase());
            assertEquals(phase,board(second).phase());
            assertFalse(doIt(second,"NEXT_PHASE").isEmpty());
            assertEquals("",doIt(first,"NEXT_PHASE"));
        }
        assertFalse(doIt(first,"NEXT_PHASE").isEmpty());
        assertFalse(doIt(first,"END_TURN").isEmpty());
        assertEquals(Opening.Phase.START,board(second).phase());
        assertEquals(1,board(second).turn());
        assertEquals(7,board(second).hand().size());
        assertEquals(43,board(second).self().deckCount());
        assertEquals(6,board(first).hand().size());
        assertTrue(board(second).canCharge());
        pass(second);
        assertEquals(2,board(first).turn());
        assertTrue(board(first).canCharge());
        assertEquals(7,board(first).hand().size());
        assertEquals("",doIt(first,"NEXT_PHASE"));
        assertFalse(send(first,charge(first,1)).isEmpty());
    }

    @Test void chargeConsumesOnlyChosenCardOnceAndDoesNotRevealIt() throws Exception {
        Account first=start(), second=other(first);
        pass(first);
        var before=board(second);
        assertFalse(send(second,charge(second,-1)).isEmpty());
        assertFalse(send(second,charge(second,7)).isEmpty());
        assertFalse(send(first,charge(first,0)).isEmpty());
        assertEquals(before,board(second));
        var action=charge(second,2);
        assertEquals("",send(second,action));
        var after=board(second);
        assertFalse(send(second,action).isEmpty());
        assertFalse(send(second,charge(second,2)).isEmpty());
        assertEquals(after,board(second));
        var kept=new ArrayList<>(before.hand());
        kept.remove(2);
        assertEquals(kept,after.hand().subList(0,6));
        assertEquals(7,after.hand().size());
        assertEquals(3,after.self().gauge());
        assertEquals(42,after.self().deckCount());
        assertTrue(after.charged());
        assertEquals(after.self(),board(first).opponent());
        assertFalse(new ObjectMapper().writeValueAsString(l.snapshot(first.id(),time)).contains(second.id()+"private"));
        assertNull(l.snapshot(second.id(),time,false).room().board());
        pass(second); pass(first);
        assertTrue(board(second).canCharge());
    }

    @Test void staleOrPausedMovesDoNotChangeBoard() {
        Account first=start(), second=other(first);
        var action=command(first,"NEXT_PHASE","","",-1);
        assertEquals("",send(first,action));
        assertFalse(send(first,action).isEmpty());
        assertEquals(Opening.Phase.MAIN,board(first).phase());
        var stale=command(first,"SKIP_TO_END","","",-1);
        var original=board(first);
        l.pause(second.id(),time);
        assertFalse(doIt(first,"SKIP_TO_END").isEmpty());
        l.resume(second.id(),time+1);
        assertFalse(send(first,stale).isEmpty());
        assertEquals(original,board(first));
        pass(first);
        assertEquals("",send(second,charge(second,1)));
        var charged=board(second);
        l.pause(second.id(),time+10);
        l.resume(second.id(),time+11000);
        assertEquals(charged,board(second));
        assertFalse(send(second,charge(second,0)).isEmpty());
    }

    @Test void lastDrawClosesPlayWithOneResult() {
        var current=start();
        for(int i=0;i<87;i++) {
            pass(current);
            current=other(current);
        }
        var ended=board(current);
        assertEquals(0,ended.self().deckCount());
        assertEquals(ended.first(),ended.winner());
        assertEquals(20,ended.log().size());
        assertFalse(doIt(current,"NEXT_PHASE").isEmpty());
        assertFalse(send(current,charge(current,0)).isEmpty());
        assertEquals(ended,board(current));
        assertEquals(1,saves.size());
        assertEquals("DECK",saves.get(0).result.reason());
        assertEquals("",doIt(current,"LEAVE"));
    }

    @Test void overdueInputCannotBeatScheduledTickOrDrawTwice(){
        var first=start();
        var late=command(first,"NEXT_PHASE","","",-1);
        time+=300000;
        assertFalse(send(first,late).isEmpty());
        assertEquals(other(first).id().toUpperCase(Locale.ROOT),board(first).active());
        assertEquals(7,board(other(first)).hand().size());
        assertFalse(l.tick(time));
        assertEquals(7,board(other(first)).hand().size());
    }
    @Test void overlappingDisconnectsFreezeUntilBothReturn(){
        start();
        time+=13000;
        l.pause("a",time);
        l.pause("b",time+1000);
        l.resume("a",time+110000);
        var frozen=l.snapshot("a",time+110000).room().sync();
        assertEquals("PAUSED",frozen.phase());
        assertEquals(11000,frozen.graceMs());
        assertEquals(287000,frozen.turnMs());
        assertFalse(frozen.turnRunning());
        time+=120999;
        l.resume("b",time);
        assertEquals(287000,l.snapshot("a",time).room().sync().turnMs());
        assertFalse(l.tick(time+286999));
        assertTrue(l.tick(time+287000));
    }
    @Test void leaveCannotBypassSurrenderAndPriorRoomCannotCloseNewOne(){
        start();
        assertFalse(doIt(a,"LEAVE").isEmpty());
        var stale=command(a,"SURRENDER","","",-1);
        l.pause("b",time);
        assertFalse(send(a,stale).isEmpty());
        assertEquals("",doIt(a,"SURRENDER"));
        assertEquals("B",board(a).winner());
        assertEquals("",doIt(a,"LEAVE"));
        assertEquals("",doIt(a,"CREATE"));
        assertEquals("B",board(b).winner());
        assertFalse(doIt(b,"SURRENDER").isEmpty());
        assertTrue(l.tick(time+Lobby.RESULT_MS));
        assertFalse(l.members.containsKey("b"));
        assertTrue(l.members.containsKey("a"));
        assertEquals(1,l.codes.size());
    }
    @Test void deadlineCannotBeResetWithRepeatedDisconnectOrLateResume(){
        start();
        l.pause("b",time);
        l.pause("b",time+3000);
        l.resume("b",time+120000);
        assertEquals("DISCONNECT",l.snapshot("a",time+120000).room().sync().endReason());
        assertEquals("A",board(b).winner());
        assertFalse(l.tick(time+120001));
    }
    @Test void bothDisconnectAtExactlySameInstantIsVoid(){
        start();
        l.pause("a",time);l.pause("b",time);
        assertTrue(l.tick(time+120000));
        assertTrue(l.members.isEmpty());
        assertTrue(l.notices.get("a").contains("無効試合"));
        assertTrue(saves.isEmpty());
    }
    @Test void unrelatedRoomKeepsRunning(){
        start();
        doIt(c,"CREATE");join(d,l.members.get("c"));ready(c);ready(d);
        l.pause("a",time);
        time+=40000;
        assertEquals(300000,l.snapshot("b",time).room().sync().turnMs());
        assertEquals(260000,l.snapshot("d",time).room().sync().turnMs());
        l.resume("a",time);
        time+=260000;
        assertTrue(l.tick(time));
        assertEquals(40000,l.snapshot("a",time).room().sync().turnMs());
        assertEquals(300000,l.snapshot("c",time).room().sync().turnMs());
    }
    private Lobby.Result result(Account p) { return l.snapshot(p.id(),time).room().result(); }

    @Test void surrenderRecordsOneImmutableGameAndNoPrivateCards() throws Exception {
        var first=start();
        var action=command(a,"SURRENDER","","",-1);
        assertEquals("",send(a,action));
        assertFalse(send(a,action).isEmpty());
        var job=saves.get(0);
        var outcome=job.result;
        assertEquals("SURRENDER",outcome.reason());
        assertEquals(a.id(),outcome.host().id());
        assertEquals("abuddy",outcome.host().buddy());
        assertEquals(first==a,outcome.hostFirst());
        assertFalse(outcome.hostWon());
        assertEquals(MatchWriter.Status.SAVING,result(a).save());
        job.status=MatchWriter.Status.RETRY;
        assertTrue(l.tick(++time));
        assertEquals(MatchWriter.Status.RETRY,result(b).save());
        job.status=MatchWriter.Status.SAVED;
        assertTrue(l.tick(++time));
        assertFalse(l.tick(++time));
        assertEquals(MatchWriter.Status.SAVED,result(b).save());
        assertNull(l.snapshot(a.id(),time,false).room().result());
        assertNull(l.snapshot(a.id(),time).room().selected());
        var json=new ObjectMapper().writeValueAsString(l.snapshot(b.id(),time));
        assertFalse(json.contains("aprivate"));
        assertFalse(json.contains("adeck"));
        assertEquals(1,saves.size());
    }
    @Test void sameRoomNewMatchNewDeckOrderAndStaleMessagesRejected(){
        start();
        var before=l.snapshot(a.id(),time).room().sync();
        assertFalse(doIt(a,"REMATCH").isEmpty());
        assertEquals("",chat(a,1));
        assertEquals("",doIt(a,"SURRENDER"));
        var stale=command(a,"LEAVE","","",-1);
        assertEquals("",doIt(b,"REMATCH"));
        assertEquals("",doIt(b,"REMATCH"));
        assertTrue(result(a).otherRequested());
        assertTrue(result(b).requested());
        assertEquals("",doIt(b,"CANCEL_REMATCH"));
        assertFalse(result(a).otherRequested());
        assertEquals("",doIt(a,"REMATCH"));
        assertEquals("",doIt(b,"REMATCH"));
        var again=l.snapshot(a.id(),time).room();
        assertNotEquals(before.id(),again.sync().id());
        assertEquals(before.code(),again.sync().code());
        assertTrue(again.chat().isEmpty());
        assertEquals(300000,again.sync().turnMs());
        assertEquals(6,board(a).hand().size());
        assertEquals(44,board(b).self().deckCount());
        assertEquals("abuddy",board(a).self().buddy().id());
        assertNull(again.result());
        assertFalse(send(a,stale).isEmpty());
        assertEquals("",doIt(b,"SURRENDER"));
        assertEquals(2,saves.size());
        assertEquals(before.id(),saves.get(0).result.id().toString());
        assertEquals(again.sync().id(),saves.get(1).result.id().toString());
        assertFalse(saves.get(0).result.hostWon());
        assertTrue(saves.get(1).result.hostWon());
        saves.get(0).status=MatchWriter.Status.SAVED;
        assertEquals(MatchWriter.Status.SAVING,result(b).save());
    }
    @Test void lostPlayerCannotStartRematchAndLeavingCancelsVotes(){
        start();
        doIt(b,"SURRENDER");doIt(a,"REMATCH");
        l.pause("a",time);
        assertTrue(result(b).offline());
        assertFalse(result(b).otherRequested());
        assertFalse(doIt(b,"REMATCH").isEmpty());
        l.resume("a",++time);
        assertFalse(result(b).offline());
        assertEquals("",doIt(b,"REMATCH"));
        assertEquals("",doIt(a,"LEAVE"));
        assertTrue(result(b).otherLeft());
        assertFalse(result(b).requested());
        assertFalse(doIt(b,"REMATCH").isEmpty());
        assertEquals(1,saves.size());
    }
    @Test void disconnectionSavedOnlyOnceEvenAfterRejoining(){
        start();
        l.pause("b",time);
        time+=120000;
        assertTrue(l.tick(time));
        assertEquals("DISCONNECT",saves.get(0).result.reason());
        assertTrue(saves.get(0).result.hostWon());
        assertTrue(result(a).offline());
        l.resume("b",++time);
        assertFalse(result(a).offline());
        l.tick(++time);
        assertEquals("",doIt(a,"LEAVE"));
        assertEquals("",doIt(b,"LEAVE"));
        assertEquals(1,saves.size());
    }
    @Test void waitingRoomAndAbandonedSetupNeverRecordMatches(){
        pair();ready(a);
        l.pause("b",time);
        time+=120000;l.tick(time);
        assertTrue(saves.isEmpty());
        assertTrue(l.members.isEmpty());
    }
}
