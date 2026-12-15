package com.example.buddywars.friend;

import com.example.buddywars.deck.ApiException;
import com.example.buddywars.profile.ProfileService.PublicProfile;
import com.example.buddywars.user.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

@Service
public class FriendService {
    private final JdbcTemplate db;
    private final UserRepository users;
    public FriendService(JdbcTemplate db, UserRepository users) { this.db = db; this.users = users; }

    public record Entry(UUID id, String state, PublicProfile profile) {}
    public record Block(UUID id, PublicProfile profile) {}
    public record Summary(List<Entry> friends, List<Entry> incoming, List<Entry> outgoing, List<Block> blocks) {}
    private record Pair(UUID id, long low, long high, long requester, String state) {
        long peer(long me) { return low == me ? high : low; }
    }

    private long user(String name) {
        return users.findByUsername(name).orElseThrow(() -> error(HttpStatus.UNAUTHORIZED,"ログインしてください")).getId();
    }
    private static ApiException error(HttpStatus status, String message) { return new ApiException(status,message); }
    private static String normalize(String id) {
        String value = id == null ? "" : id.strip().toUpperCase(Locale.ROOT);
        if (!value.matches("BW-[0-9A-F]{16}")) throw error(HttpStatus.BAD_REQUEST,"プレイヤーIDの形式が正しくありません");
        return value;
    }
    // Serialize short relationship mutations across app instances on the same DB.
    // No user-supplied lock keys; all mutations use the same transaction lock.
    private void lock() { db.query("SELECT pg_advisory_xact_lock(194271930, 1)", (rs,n) -> Boolean.TRUE); }
    private long target(String id) {
        return db.query("SELECT user_id FROM user_profiles WHERE public_id=? AND discoverable=true",
            (rs,n) -> rs.getLong(1), normalize(id)).stream().findFirst()
            .orElseThrow(() -> error(HttpStatus.NOT_FOUND,"公開プロフィールが見つかりません"));
    }
    private boolean blocked(long a, long b) {
        return Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM user_blocks WHERE
                (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?))
            """, Boolean.class,a,b,b,a));
    }
    @Transactional(readOnly=true)
    public void assertSearchAllowed(String username, String id) {
        long me = user(username);
        long other = target(id);
        if (blocked(me,other)) throw error(HttpStatus.NOT_FOUND,"公開プロフィールが見つかりません");
    }
    private static PublicProfile profile(ResultSet r) throws SQLException {
        if (!r.getBoolean("discoverable")) return null;
        return new PublicProfile(r.getString("public_id"),r.getString("player_name"),r.getString("icon_card_id"),
            r.getString("buddy_card_id"),r.getString("title"),r.getString("favorite_world"),r.getString("bio"));
    }
    private static Pair pair(ResultSet r, int n) throws SQLException {
        return new Pair(r.getObject("id",UUID.class),r.getLong("user_low"),r.getLong("user_high"),
            r.getLong("requester_id"),r.getString("state"));
    }
    private Pair owned(UUID id,long me) {
        return db.query("SELECT * FROM friend_requests WHERE id=? AND (user_low=? OR user_high=?)",
            FriendService::pair,id,me,me).stream().findFirst()
            .orElseThrow(() -> error(HttpStatus.NOT_FOUND,"対象が見つかりません"));
    }
    @Transactional(readOnly=true)
    public long countIncoming(String username) {
        long me=user(username);
        return db.queryForObject("""
            SELECT count(*) FROM friend_requests f
            WHERE f.state='PENDING' AND f.requester_id<>? AND (f.user_low=? OR f.user_high=?)
              AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE
                (b.blocker_id=? AND b.blocked_id=f.requester_id) OR (b.blocker_id=f.requester_id AND b.blocked_id=?))
            """,Long.class,me,me,me,me,me);
    }
    @Transactional(readOnly=true)
    public Summary list(String username) {
        long me = user(username);
        List<Entry> entries = db.query("""
            SELECT f.id, f.state, f.requester_id, p.*
            FROM friend_requests f
            JOIN user_profiles p ON p.user_id=CASE WHEN f.user_low=? THEN f.user_high ELSE f.user_low END
            WHERE (f.user_low=? OR f.user_high=?) AND f.state IN ('PENDING','ACCEPTED')
              AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE
                (b.blocker_id=? AND b.blocked_id=p.user_id) OR (b.blocker_id=p.user_id AND b.blocked_id=?))
            ORDER BY f.updated_at DESC
            """, (r,n) -> new Entry(r.getObject("id",UUID.class),
            "ACCEPTED".equals(r.getString("state")) ? "FRIEND" : r.getLong("requester_id")==me ? "OUTGOING" : "INCOMING",
            profile(r)),me,me,me,me,me);
        List<Block> blocks = db.query("""
            SELECT b.id, p.* FROM user_blocks b JOIN user_profiles p ON p.user_id=b.blocked_id
            WHERE b.blocker_id=? ORDER BY b.created_at DESC
            """,(r,n)->new Block(r.getObject("id",UUID.class),profile(r)),me);
        return new Summary(entries.stream().filter(e->e.state().equals("FRIEND")).toList(),
            entries.stream().filter(e->e.state().equals("INCOMING")).toList(),
            entries.stream().filter(e->e.state().equals("OUTGOING")).toList(),blocks);
    }
    @Transactional
    public void request(String username,String id) {
        long me=user(username); lock();
        long other=target(id);
        if(me==other) throw error(HttpStatus.BAD_REQUEST,"自分には申請できません");
        if(blocked(me,other)) throw error(HttpStatus.NOT_FOUND,"公開プロフィールが見つかりません");
        if(!Boolean.TRUE.equals(db.queryForObject("SELECT discoverable FROM user_profiles WHERE user_id=?",Boolean.class,me)))
            throw error(HttpStatus.BAD_REQUEST,"フレンド申請には自分のプロフィールを公開してください");
        long low=Math.min(me,other), high=Math.max(me,other);
        List<Pair> existing=db.query("SELECT * FROM friend_requests WHERE user_low=? AND user_high=?",FriendService::pair,low,high);
        if(!existing.isEmpty() && List.of("PENDING","ACCEPTED").contains(existing.get(0).state()))
            throw error(HttpStatus.CONFLICT,"すでに申請中、またはフレンド登録済みです");
        if(!existing.isEmpty() && Boolean.TRUE.equals(db.queryForObject(
            "SELECT updated_at > now()-interval '24 hours' FROM friend_requests WHERE id=?",Boolean.class,existing.get(0).id())))
            throw error(HttpStatus.TOO_MANY_REQUESTS,"同じ相手への再申請は24時間後に行えます");
        if(db.queryForObject("SELECT count(*) FROM friend_requests WHERE requester_id=? AND requested_at>now()-interval '1 hour'",Long.class,me)>=10)
            throw error(HttpStatus.TOO_MANY_REQUESTS,"申請回数の上限です。時間をおいてお試しください");
        if(db.queryForObject("SELECT count(*) FROM friend_requests WHERE requester_id=? AND state='PENDING'",Long.class,me)>=50)
            throw error(HttpStatus.TOO_MANY_REQUESTS,"送信中の申請が50件に達しています");
        if(db.queryForObject("SELECT count(*) FROM friend_requests WHERE state='PENDING' AND requester_id<>? AND (user_low=? OR user_high=?)",Long.class,other,other,other)>=50)
            throw error(HttpStatus.CONFLICT,"相手は現在申請を受け付けられません");
        if(existing.isEmpty()) db.update("INSERT INTO friend_requests(id,user_low,user_high,requester_id,state) VALUES(?,?,?,?,'PENDING')",UUID.randomUUID(),low,high,me);
        else db.update("UPDATE friend_requests SET requester_id=?,state='PENDING',requested_at=now(),updated_at=now() WHERE id=?",me,existing.get(0).id());
    }
    @Transactional
    public void action(String username,UUID id,String action) {
        long me=user(username); lock(); Pair p=owned(id,me);
        String next;
        switch(action) {
            case "accept" -> {
                if(!p.state().equals("PENDING")||p.requester()==me||blocked(me,p.peer(me))) throw invalid();
                next="ACCEPTED";
            }
            case "decline" -> {if(!p.state().equals("PENDING")||p.requester()==me) throw invalid(); next="DECLINED";}
            case "cancel" -> {if(!p.state().equals("PENDING")||p.requester()!=me) throw invalid(); next="CANCELLED";}
            case "remove" -> {if(!p.state().equals("ACCEPTED")) throw invalid(); next="REMOVED";}
            case "block" -> {
                if(!List.of("PENDING","ACCEPTED").contains(p.state())) throw invalid();
                addBlock(me,p.peer(me)); return;
            }
            default -> throw error(HttpStatus.BAD_REQUEST,"操作が正しくありません");
        }
        db.update("UPDATE friend_requests SET state=?,updated_at=now() WHERE id=?",next,id);
    }
    private static ApiException invalid() { return error(HttpStatus.CONFLICT,"現在の状態では操作できません。一覧を更新してください"); }
    private void addBlock(long me,long other) {
        if(me==other) throw error(HttpStatus.BAD_REQUEST,"自分はブロックできません");
        db.update("INSERT INTO user_blocks(id,blocker_id,blocked_id) VALUES(?,?,?) ON CONFLICT(blocker_id,blocked_id) DO NOTHING",UUID.randomUUID(),me,other);
        db.update("UPDATE friend_requests SET state='REMOVED',updated_at=now() WHERE user_low=? AND user_high=? AND state IN ('PENDING','ACCEPTED')",Math.min(me,other),Math.max(me,other));
    }
    @Transactional
    public void block(String username,String id) {long me=user(username);lock();addBlock(me,target(id));}
    @Transactional
    public void unblock(String username,UUID id) {
        long me=user(username);lock();
        if(db.update("DELETE FROM user_blocks WHERE id=? AND blocker_id=?",id,me)==0)
            throw error(HttpStatus.NOT_FOUND,"対象が見つかりません");
    }
}
