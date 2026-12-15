package com.example.buddywars.deck;

import java.time.Instant;
import java.util.List;

/** APIで受け渡すデータの形（ブラウザのJSONと対応）。 */
public final class DeckDtos {

    private DeckDtos() {
    }

    /** デッキ内のカード1種類。id はカードID（例: BT01/0001） */
    public record DeckCardDto(String id, int count, int secretCount) {
    }

    /** 保存・上書きのリクエスト。deckId はワールドのデッキID（例: dragon_deck） */
    public record DeckRequest(String name, String deckId, String buddyCardId, List<DeckCardDto> cards) {
    }

    public record DeckResponse(Long id, String name, String deckId, String buddyCardId,
                               List<DeckCardDto> cards, Instant updatedAt) {

        static DeckResponse from(UserDeck deck) {
            List<DeckCardDto> cards = deck.getCards().stream()
                .map(c -> new DeckCardDto(c.getCardId(), c.getCount(), c.getSecretCount()))
                .toList();
            return new DeckResponse(deck.getId(), deck.getName(), deck.getWorldDeckId(),
                deck.getBuddyCardId(), cards, deck.getUpdatedAt());
        }
    }
}
