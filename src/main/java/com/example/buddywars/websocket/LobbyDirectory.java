package com.example.buddywars.websocket;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 表示に必要な項目だけを読み取る。相互のブロックを優先し、非公開プロフィールは一覧から除く。 */
@Service
public class LobbyDirectory {
    record Card(String name, String icon, String title) {}
    record Account(String id, Card card, boolean visible, Map<String,Card> friends, Set<String> blocked) {
        Card display(boolean self) {
            return self || visible ? card : new Card("非公開プレイヤー", null, null);
        }
        boolean accepts(Account other) {
            return !id.equals(other.id) && !blocked.contains(other.id) && !other.blocked.contains(id);
        }
        boolean mutual(Account other) {
            return accepts(other) && visible && other.visible &&
                    friends.containsKey(other.id) && other.friends.containsKey(id);
        }
    }

    private final JdbcTemplate db;
    public LobbyDirectory(JdbcTemplate db) { this.db = db; }

    @Transactional(readOnly=true)
    public Account load(String username) {
        Map<String,Card> friends = new LinkedHashMap<>();
        Set<String> blocked = new HashSet<>();
        return db.query("""
            WITH me AS (SELECT u.id FROM users u WHERE u.username=?),
            contacts AS (
                SELECT me.id AS uid, 'SELF' AS kind FROM me
                UNION ALL
                SELECT CASE WHEN f.user_low=me.id THEN f.user_high ELSE f.user_low END, 'FRIEND'
                  FROM friend_requests f JOIN me ON (f.user_low=me.id OR f.user_high=me.id)
                  WHERE f.state='ACCEPTED'
                UNION ALL
                SELECT CASE WHEN b.blocker_id=me.id THEN b.blocked_id ELSE b.blocker_id END, 'BLOCK'
                  FROM user_blocks b JOIN me ON (b.blocker_id=me.id OR b.blocked_id=me.id)
            )
            SELECT c.kind,p.public_id,p.player_name,p.icon_card_id,p.title,p.discoverable
              FROM contacts c JOIN user_profiles p ON p.user_id=c.uid ORDER BY p.player_name,p.public_id
            """, rs -> {
                Account self = null;
                while (rs.next()) {
                    String id = rs.getString("public_id");
                    boolean visible = rs.getBoolean("discoverable");
                    Card card = new Card(rs.getString("player_name"),rs.getString("icon_card_id"),rs.getString("title"));
                    switch (rs.getString("kind")) {
                        case "SELF" -> self = new Account(id,card,visible,friends,blocked);
                        case "BLOCK" -> blocked.add(id);
                        case "FRIEND" -> { if (visible) friends.put(id,card); }
                    }
                }
                if (self == null) throw new IllegalStateException("プロフィール未登録");
                friends.keySet().removeAll(blocked);
                return self;
            }, username);
    }
}
