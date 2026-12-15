package com.example.buddywars.deck;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;

/** デッキ内の1種類のカード（カードID・枚数・うちシークレット版の枚数）。テーブル user_deck_cards の1行。 */
@Embeddable
public class DeckCardEntry {

    @Column(name = "card_id", nullable = false, length = 40)
    private String cardId;

    // count は SQL の予約語なので、列名は card_count にしている
    @Column(name = "card_count", nullable = false)
    private int count;

    @Column(name = "secret_count", nullable = false)
    private int secretCount;

    protected DeckCardEntry() {
        // JPA用
    }

    public DeckCardEntry(String cardId, int count, int secretCount) {
        this.cardId = cardId;
        this.count = count;
        this.secretCount = secretCount;
    }

    public String getCardId() {
        return cardId;
    }

    public int getCount() {
        return count;
    }

    public int getSecretCount() {
        return secretCount;
    }
}
