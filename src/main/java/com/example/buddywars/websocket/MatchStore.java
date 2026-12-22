package com.example.buddywars.websocket;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/** 1試合を1行で保存し、2人分の戦績は同じ行から計算する。 */
@Repository
public class MatchStore {
    private final JdbcTemplate db;
    public MatchStore(JdbcTemplate db) { this.db=db; }

    record Participant(String id,boolean visible,String world,String buddy,int life) {}
    record Outcome(UUID id,Instant endedAt,Participant host,Participant guest,
                   boolean hostFirst,boolean hostWon,int turn,String reason) {}
    public record Row(Instant endedAt,String opponent,boolean won,boolean first,
                      String world,String otherWorld,String buddy,String otherBuddy,
                      int life,int otherLife,int turn,String reason) {}
    public record Page(long wins,long losses,int page,int pageSize,List<Row> matches) {}
    static final int PAGE_SIZE=10;

    public void save(Outcome game) {
        var a=game.host();
        var b=game.guest();
        int inserted=db.update("""
            INSERT INTO online_matches
                (match_id,ended_at,host_id,guest_id,host_public,guest_public,host_world,guest_world,
                 host_buddy,guest_buddy,host_life,guest_life,host_first,host_won,turn_no,reason)
            SELECT ?,?,a.user_id,b.user_id,?,?,?,?,?,?,?,?,?,?,?,?
            FROM user_profiles a CROSS JOIN user_profiles b
            WHERE a.public_id=? AND b.public_id=?
            ON CONFLICT (match_id) DO NOTHING
            """,game.id(),Timestamp.from(game.endedAt()),a.visible(),b.visible(),a.world(),b.world(),
                a.buddy(),b.buddy(),a.life(),b.life(),game.hostFirst(),game.hostWon(),
                game.turn(),game.reason(),a.id(),b.id());
        if(inserted==0 && !Boolean.TRUE.equals(db.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM online_matches WHERE match_id=?)",Boolean.class,game.id())))
            throw new IllegalStateException("対戦者のプロフィールを確認できません。");
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Page history(String username,int page) {
        long id=db.queryForObject("SELECT id FROM users WHERE username=?",Long.class,username);
        long[] counts=db.queryForObject("""
            SELECT count(*) FILTER (WHERE (host_id=?)=host_won), count(*)
            FROM online_matches WHERE host_id=? OR guest_id=?
            """,(rs,n)->new long[]{rs.getLong(1),rs.getLong(2)},id,id,id);
        int last=(int)Math.min(Integer.MAX_VALUE,Math.max(0,counts[1]-1)/PAGE_SIZE);
        int current=Math.min(last,Math.max(0,page));
        List<Row> rows=db.query("""
            WITH games AS (
                SELECT m.*,host_id=? AS mine FROM online_matches m
                WHERE host_id=? OR guest_id=?
                ORDER BY ended_at DESC,match_id DESC LIMIT ? OFFSET ?
            )
            SELECT games.*,
              CASE WHEN (CASE WHEN mine THEN guest_public ELSE host_public END)
                      AND p.discoverable AND NOT EXISTS(
                        SELECT 1 FROM user_blocks b WHERE
                          (b.blocker_id=? AND b.blocked_id=p.user_id)
                          OR (b.blocker_id=p.user_id AND b.blocked_id=?))
                   THEN p.player_name ELSE '非公開プレイヤー' END AS opponent
            FROM games LEFT JOIN user_profiles p ON p.user_id=CASE WHEN mine THEN guest_id ELSE host_id END
            ORDER BY ended_at DESC,match_id DESC
            """,(rs,n)->{
                boolean me=rs.getBoolean("mine");
                String self=me?"host_":"guest_",other=me?"guest_":"host_";
                return new Row(rs.getTimestamp("ended_at").toInstant(),rs.getString("opponent"),
                    me==rs.getBoolean("host_won"),me==rs.getBoolean("host_first"),
                    rs.getString(self+"world"),rs.getString(other+"world"),
                    rs.getString(self+"buddy"),rs.getString(other+"buddy"),
                    rs.getInt(self+"life"),rs.getInt(other+"life"),rs.getInt("turn_no"),rs.getString("reason"));
            },id,id,id,PAGE_SIZE,(long)current*PAGE_SIZE,id,id);
        return new Page(counts[0],counts[1]-counts[0],current,PAGE_SIZE,rows);
    }
}
