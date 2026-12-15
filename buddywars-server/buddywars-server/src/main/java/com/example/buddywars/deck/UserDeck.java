package com.example.buddywars.deck;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import com.example.buddywars.user.AppUser;

import jakarta.persistence.CollectionTable;
import jakarta.persistence.Column;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;

/** アカウントに保存された、自分で組んだデッキ。テーブル名は user_decks。 */
@Entity
@Table(name = "user_decks")
public class UserDeck {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    private AppUser user;

    @Column(nullable = false, length = 30)
    private String name;

    /** どのワールドのデッキか（decks.json の id。例: dragon_deck） */
    @Column(name = "world_deck_id", nullable = false, length = 40)
    private String worldDeckId;

    @Column(name = "buddy_card_id", nullable = false, length = 40)
    private String buddyCardId;

    @ElementCollection(fetch = FetchType.EAGER)
    @CollectionTable(name = "user_deck_cards", joinColumns = @JoinColumn(name = "deck_id"))
    private List<DeckCardEntry> cards = new ArrayList<>();

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt = Instant.now();

    protected UserDeck() {
        // JPA用
    }

    public UserDeck(AppUser user) {
        this.user = user;
    }

    /** 名前・ワールド・バディ・カード内容をまとめて入れ替える（新規作成・上書き保存の両方で使う）。 */
    public void replaceWith(String name, String worldDeckId, String buddyCardId, List<DeckCardEntry> newCards) {
        this.name = name;
        this.worldDeckId = worldDeckId;
        this.buddyCardId = buddyCardId;
        this.cards.clear();
        this.cards.addAll(newCards);
        this.updatedAt = Instant.now();
    }

    public Long getId() {
        return id;
    }

    public String getName() {
        return name;
    }

    public String getWorldDeckId() {
        return worldDeckId;
    }

    public String getBuddyCardId() {
        return buddyCardId;
    }

    public List<DeckCardEntry> getCards() {
        return cards;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
