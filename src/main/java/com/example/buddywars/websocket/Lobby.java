package com.example.buddywars.websocket;

import java.security.SecureRandom;
import com.example.buddywars.deck.DeckService.BattleDeck;
import java.util.*;
import java.time.Instant;
import java.util.function.Consumer;
import static com.example.buddywars.websocket.LobbyDirectory.*;

/** ロビーの状態遷移。LobbySocket のロック内でのみ呼ぶ。DB・ネットワークの待ち時間を持ち込まない。 */
final class Lobby {
    static final long OFFER_MS = 60_000;
    static final List<String> PHRASES = List.of("よろしくお願いします！","準備OK！","少し待ってください",
            "ありがとう！","ナイス！","すごい！","もう一戦お願いします","お疲れさまでした！");
    record Line(String seat, int phrase) {}
    record Friend(String id, Card card, String status) {}
    record Offer(String id, Card from, long leftMs) {}
    record Sync(String code, String id, long revision, String seat, String phase, long graceMs,
                long turnMs, boolean turnRunning, String endReason) {}
    record Selection(Long id, String name, String world, String buddy, boolean secret) {}
    record Result(MatchWriter.Status save,String reason,boolean requested,boolean otherRequested,
                  boolean otherLeft,boolean offline) {}
    record RoomView(Sync sync, Card other, boolean locked, boolean ready, boolean otherReady,
                    boolean playing, String invited, long inviteMs, List<Line> chat, Selection selected, Opening.View board, Result result) {}
    record State(Card me, boolean visible, List<Friend> friends, Offer incoming, RoomView room,
                 List<String> phrases) {}
    record Invite(String id, Room room, String target, long end) {}
    static final class Room {
        ProbeRoom match;
        final Set<String> rematch=new HashSet<>();
        boolean hostPublic,guestPublic;
        MatchWriter.Job job;
        MatchWriter.Status lastStatus;
        final String hash;
        final Map<String,BattleDeck> decks = new HashMap<>();
        Opening board;
        long resultUntil;
        boolean finished() { return playing() && board.finished(); }
        final Deque<Line> chat = new ArrayDeque<>();
        Invite offer;
        Account owner, guest;
        Room(Account a, String code, String hash) {
            owner = a;
            this.hash = hash;
            match = new ProbeRoom(code,seat(a));
        }
        static ProbeRoom.Seat seat(Account p) {
            // 名前・画像・称号は閲覧者別に RoomView で提供する。
            return new ProbeRoom.Seat(p.id(),"");
        }
        boolean playing() { return board != null; }
        long revision(long connectionVersion) {
            return connectionVersion + (playing() ? board.version() : 0);
        }
        boolean open() { return guest == null && !match.paused(); }
        boolean host(String id) { return owner.id().equals(id); }
        Account other(String id) { return host(id) ? guest : owner; }
    }
    private final Consumer<MatchWriter.Job> write;
    Lobby(Consumer<MatchWriter.Job> write) { this.write=write; }
    private final MainPhase rules = new MainPhase();
    private final SecureRandom random = new SecureRandom();
    final Map<String,Account> connected = new HashMap<>();
    final Map<String,Room> members = new HashMap<>();
    final Map<String,Room> codes = new HashMap<>();
    final Map<String,Invite> inbox = new HashMap<>();
    final Map<String,String> notices = new HashMap<>();
    private final Map<String,Long> chatAfter = new HashMap<>();
    private final Map<String,Long> inviteAfter = new HashMap<>();

    void update(Account p) {
        connected.put(p.id(),p);
        Room r = members.get(p.id());
        if (r != null) {
            if (r.host(p.id())) r.owner = p;
            else r.guest = p;
            if (r.guest != null && !r.owner.accepts(r.guest)) {
                close(r,"ルームを終了しました。");
            } else if (r.offer != null && !eligible(p,r.offer.target())) {
                clear(r,"招待を終了しました。");
            }
        }
        Invite incoming = inbox.get(p.id());
        if (incoming != null && !incoming.room().owner.mutual(p)) clear(incoming.room(),"招待を終了しました。");
    }

    private boolean eligible(Account from, String to) {
        Account candidate = connected.get(to);
        return candidate != null && from.mutual(candidate);
    }

    void resume(String id, long now) {
        Room r = members.get(id);
        if (r!=null && r.match.expired(now)) advance(r,now);
        if (r != null && members.get(id)==r) {
            r.match.resume(id,now);
            if (r.playing() && !r.match.paused()) r.board.resume(now);
        }
    }

    void pause(String id, long now) {
        Room r = members.get(id);
        if (r != null) {
            r.match.tick(now);
            if (r.playing() && !r.finished() && !r.match.paused()) r.board.pause(now);
            capture(r,now);
            r.rematch.remove(id);
            r.match.disconnect(id,now);
        }
    }

    private void clear(Room room, String message) {
        if (room.offer == null) return;
        inbox.remove(room.offer.target());
        room.offer = null;
        if (!message.isEmpty()) notices.put(room.owner.id(),message);
    }
    private void close(Room r, String reason) {
        clear(r,"");
        codes.remove(r.match.code());
        if(members.remove(r.owner.id(),r)) notices.put(r.owner.id(),reason);
        if(r.guest!=null && members.remove(r.guest.id(),r)) notices.put(r.guest.id(),reason);
    }

    private Room create(Account p, String hash) {
        String code;
        do { code = String.format(Locale.ROOT,"%06d",random.nextInt(1_000_000)); }
        while (codes.containsKey(code));
        Room r = new Room(p,code,hash);
        codes.put(code,r);
        members.put(p.id(),r);
        dismiss(p.id());
        return r;
    }

    private void dismiss(String id) {
        Invite offer = inbox.get(id);
        if (offer != null) clear(offer.room(),"相手が招待を辞退しました。");
    }

    private String join(Room room, Account p) {
        if (room == null || !room.open() || !p.accepts(room.owner)
                || !room.match.join(Room.seat(p))) return "このルームには参加できません。";
        clear(room,"");
        dismiss(p.id());
        room.guest = p;
        members.put(p.id(),room);
        return "";
    }

    // パスワードは照合後の部屋参照だけを受け取る。生の入力値は保存しない。
    record Action(String op, String id, long rev, String target, String invitation, int phrase, int handIndex,
                  MainPhase.Choice choice, List<String> attackers, SpellPhase.Choice spell, Boolean payTax) {
        Action(String op, String id, long rev, String target, String invitation, int phrase, int handIndex) {
            this(op,id,rev,target,invitation,phrase,handIndex,null,List.of(),null,null);
        }
    }
    String act(Account p, Action action, Room verified, String hash, long now) {
        return act(p,action,verified,hash,now,null);
    }

    String act(Account p, Action action, Room verified, String hash, long now, BattleDeck deck) {
        Room before=members.get(p.id());
        try { return apply(p,action,verified,hash,now,deck); }
        finally { if(before!=null)capture(before,now); }
    }

    private String apply(Account p,Action action,Room verified,String hash,long now,BattleDeck deck) {
        String id = p.id(), op = action.op();
        Room room = members.get(id);
        // スケジューラーの次の実行を待たず、締切ちょうどの操作も先に判定する。
        if(room!=null && advance(room,now))return "ルームの状態が変わりました。";
        if ("REFRESH".equals(op)) return "";
        if (room != null && !room.match.view(id,now).id().equals(action.id())) return "ルームの状態が変わりました。";
        if (room == null && !action.id().isEmpty()) return "そのルームは終了しました。";
        if (room == null && codes.size() >= 1000 && ("CREATE".equals(op) || "INVITE".equals(op)))
            return "ルームの空きがありません。";
        if ("INVITE".equals(op)) {
            if (room != null && (!room.host(id) || !room.open() || room.offer != null))
                return "現在は招待できません。";
            String target = action.target();
            if (!eligible(p,target) || members.containsKey(target) || inbox.containsKey(target))
                return "相手は現在、招待を受け取れません。";
            if (now < inviteAfter.getOrDefault(id,0L)) return "少し待ってから再度招待してください。";
            if (room == null) room = create(p,"");
            inviteAfter.put(id,now+3000);
            room.offer = new Invite(UUID.randomUUID().toString(),room,target,now+OFFER_MS);
            inbox.put(target,room.offer);
            return "";
        }
        if (room == null) {
            switch (op) {
                case "CREATE" -> { create(p,hash); return ""; }
                case "JOIN" -> {
                    if (verified == null || codes.get(verified.match.code()) != verified || verified.offer != null)
                        return "入室できません。番号・パスワードと空き状況を確認してください。";
                    return join(verified,p);
                }
                case "ACCEPT", "DECLINE" -> {
                    Invite offer = inbox.get(id);
                    if (offer == null || !offer.id().equals(action.invitation()) || now >= offer.end())
                        return "この招待は終了しています。";
                    if ("DECLINE".equals(op)) { dismiss(id); return ""; }
                    if (!p.mutual(offer.room().owner)) return "この招待は利用できません。";
                    return join(offer.room(),p);
                }
                default -> { return "ルームを選択してください。"; }
            }
        }
        if ("LEAVE".equals(op)) {
            if(room.playing()){
                if(!room.finished())return "対戦中に退出するには投了してください。";
                // 先にホームに戻った側は新しいルームへ参加できる。もう一方には結果を残す。
                room.rematch.clear();
                members.remove(id,room);
                if(members.get(room.other(id).id())!=room)codes.remove(room.match.code(),room);
            }else close(room,"退出によりルームを終了しました。");
            return "";
        }
        if(room.finished()){
            if("CANCEL_REMATCH".equals(op)){room.rematch.remove(id);return "";}
            if(!"REMATCH".equals(op))return "対戦は終了しています。";
            if(members.get(room.other(id).id())!=room)return "相手が退出しました。";
            if(room.match.paused())return "相手の再接続を待っています。";
            if(action.rev()!=room.revision(room.match.view(id,now).revision()))
                return "接続状態が変わりました。再度確認してください。";
            room.rematch.add(id);
            if(room.rematch.size()==2) start(room,now,true);
            return "";
        }
        if ("SURRENDER".equals(op) && room.playing()) {
            if(action.rev()!=room.revision(room.match.view(id,now).revision()))
                return "盤面が更新されました。投了する場合は再度確認してください。";
            room.board.forfeit(room.host(id),false,now);
            return "";
        }
        if ("CANCEL".equals(op) && room.host(id) && room.offer != null &&
                room.offer.target().equals(action.target())) {
            clear(room,"招待を取り消しました。");
            return "";
        }
        if (room.guest == null || room.match.paused()) return "相手の接続を待っています。";
        if ("CHAT".equals(op)) {
            if (action.phrase() < 0 || action.phrase() >= PHRASES.size()) return "定型文を選択してください。";
            if (now < chatAfter.getOrDefault(id,0L)) return "少し待ってから送信してください。";
            chatAfter.put(id,now+900);
            if (room.chat.size() >= 20) room.chat.removeFirst();
            room.chat.addLast(new Line(room.host(id) ? "A" : "B",action.phrase()));
            return "";
        }
        if (room.playing()) {
            // 版番号は手札の位置と対応する。再送、交代直後の遅延操作、再接続前の操作を拒否。
            if (action.rev() != room.revision(room.match.view(id,now).revision()))
                return "盤面が更新されました。現在の状態を確認してください。";
            if ("ANSWER".equals(op))return room.board.respond(room.host(id),action.handIndex(),now);
            if ("QUICK".equals(op) || "ACTIVATE".equals(op))
                return room.board.ability(room.host(id),op,action.handIndex(),action.target());
            if ("ATTACK".equals(op) || "RETALIATE".equals(op))
                return room.board.fight(room.host(id),op,action.attackers(),action.target(),now,action.payTax());
            if ("SET".equals(op) || "ACTIVATE_SET".equals(op) || "RESOLVE_SOUL".equals(op) || "FINISH".equals(op))
                return room.board.special(room.host(id),op,action.handIndex(),action.target());
            if ("CAST".equals(op))
                return room.board.cast(room.host(id),action.handIndex(),action.spell());
            return room.board.play(room.host(id),op,action.handIndex(),action.choice());
        }
        if ("READY".equals(op) || "UNREADY".equals(op)) {
            if (!room.match.current(action.id(),action.rev())) return "接続状態が変わりました。もう一度操作してください。";
            if ("UNREADY".equals(op)) {
                room.decks.remove(id);
                return "";
            }
            if (deck == null) return "マイデッキを選択してください。";
            if (room.decks.containsKey(id)) return "選び直すには準備を取り消してください。";
            room.decks.put(id,deck);
            if (room.decks.size()==2) start(room,now,false);
            return "";
        }
        return "現在その操作はできません。";
    }

    private void start(Room r,long now,boolean again) {
        var board=new Opening(r.decks.get(r.owner.id()),r.decks.get(r.guest.id()),random,rules);
        if(again){
            // 6桁の番号はそのまま。試合IDを更新して旧試合の遅延操作を拒否する。
            r.match=new ProbeRoom(r.match.code(),Room.seat(r.owner));
            r.match.join(Room.seat(r.guest));
            r.chat.clear();
        }
        r.job=null;
        r.resultUntil=0;
        r.lastStatus=null;
        r.rematch.clear();
        r.hostPublic=r.owner.visible();
        r.guestPublic=r.guest.visible();
        r.board=board;
        board.startClock(now);
    }

    private MatchStore.Participant participant(Account p,boolean visible,Opening.Field f){
        return new MatchStore.Participant(p.id(),visible && p.visible(),f.world(),f.buddy().id(),f.life());
    }
    // 確定時の値だけを切り出す。試合中の手札、山札、ルーム番号、デッキ名は保存しない。
    private void capture(Room r,long now) {
        if(!r.finished() || r.job!=null)return;
        var v=r.board.view(true,now);
        boolean won="A".equals(v.winner());
        String reason=r.board.endReason();
        if(reason.isEmpty()){
            var loser=won?v.opponent():v.self();
            reason=v.chessWin()?"CHESS":loser.life()<=0?"LIFE":"DECK";
        }
        var match=new MatchStore.Outcome(UUID.fromString(r.match.view(r.owner.id(),now).id()),Instant.now(),
            participant(r.owner,r.hostPublic,v.self()),participant(r.guest,r.guestPublic,v.opponent()),
            "A".equals(v.first()),won,v.turn(),reason);
        r.resultUntil=now+RESULT_MS;
        r.job=new MatchWriter.Job(match);
        r.lastStatus=r.job.status;
        write.accept(r.job);
    }

    private Result result(Room r,String id) {
        if(r.job==null)return null;
        String other=r.other(id).id();
        return new Result(r.job.status,r.job.result.reason(),r.rematch.contains(id),r.rematch.contains(other),
                members.get(other)!=r,r.match.paused());
    }

    // 保存済みの履歴と別に、最終盤面を確認できる時間。

    static final long RESULT_MS=300_000L;
    private boolean advance(Room room,long now) {
        if(room.finished()){
            if(room.resultUntil==0)room.resultUntil=now+RESULT_MS;
            if(now<room.resultUntil)return false;
            close(room,"結果の確認時間が終了しました。");
            return true;
        }
        if(room.match.expired(now)){
            String lost=room.match.expiredSeat(now);
            if(!room.playing()) close(room,"再接続の期限を過ぎたため、ルームを終了しました。");
            else if(lost.isEmpty())close(room,"両者が同時に再接続期限を超えたため、無効試合となりました。");
            else {
                room.board.forfeit("A".equals(lost),true,now);
                capture(room,now);
            }
            return true;
        }
        if(room.offer!=null && now>=room.offer.end()){
            clear(room,"招待の有効期限が切れました。");
            return true;
        }
        boolean changed=room.match.tick(now);
        if(room.playing() && !room.match.paused()){
            changed|=room.board.tick(now);
            capture(room,now);
        }
        return changed;
    }

    boolean tick(long now) {
        boolean changed = false;
        for (Room room : List.copyOf(codes.values())) {
            changed |= advance(room,now);
            if(room.job!=null && room.lastStatus!=room.job.status){
                room.lastStatus=room.job.status;
                changed=true;
            }
        }
        chatAfter.values().removeIf(deadline -> deadline <= now);
        inviteAfter.values().removeIf(deadline -> deadline <= now);
        return changed;
    }

    private String presence(Account me, String id) {
        if (!eligible(me,id)) return "OFFLINE";
        Room room = members.get(id);
        if (room == null) return "ONLINE";
        return room.playing() ? "PLAYING" : "ROOM";
    }
    State snapshot(String id, long now) { return snapshot(id,now,true); }

    State snapshot(String id, long now, boolean player) {
        Account p = connected.get(id);
        List<Friend> list = new ArrayList<>();
        for (var e : p.friends().entrySet())
            list.add(new Friend(e.getKey(),e.getValue(),presence(p,e.getKey())));
        Invite inv = inbox.get(id);
        Offer invitation = inv == null ? null : new Offer(inv.id(),inv.room().owner.card(),inv.end()-now);
        Room r = members.get(id);
        RoomView view = null;
        if (r != null) {
            Account other = r.other(id);
            var conn = r.match.view(id,now);
            var sync = new Sync(conn.code(),conn.id(),r.revision(conn.revision()),conn.seat(),
                    r.playing() && (r.finished() || !r.match.paused()) ? r.board.phaseName() : conn.phase(),
                    r.finished()?0:conn.graceMs(),r.playing()?r.board.remaining(now):0,
                    r.playing() && r.board.running(),r.playing()?r.board.endReason():"");
            BattleDeck mine = r.playing()?null:r.decks.get(id);
            var selection = !player || mine == null ? null : new Selection(mine.id(),mine.name(),mine.world(),mine.buddy(),
                    mine.cards().stream().anyMatch(c -> c.id().equals(mine.buddy()) && c.secretCount() > 0));
            view = new RoomView(sync, other == null ? null : other.display(false),
                    !r.hash.isEmpty(),r.playing() || mine != null,r.playing() || (other != null && r.decks.containsKey(other.id())),
                    r.playing(), r.offer == null ? null : r.offer.target(),r.offer == null ? 0 : r.offer.end()-now,
                    List.copyOf(r.chat),selection,player && r.playing() ? r.board.view(r.host(id),now) : null,
                    player?result(r,id):null);
        }
        return new State(p.card(),p.visible(),list,invitation,view,PHRASES);
    }
}
