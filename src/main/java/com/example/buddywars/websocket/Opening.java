package com.example.buddywars.websocket;

import com.example.buddywars.deck.DeckService.BattleDeck;
import java.security.SecureRandom;
import java.util.*;

/** 盤面はサーバーだけで保持する。WebSocketには閲覧者用のViewのみを渡す。 */
final class Opening {
    record Piece(String id, boolean secret) {}
    record Field(String world, Piece buddy, int life, int gauge, int handCount, int deckCount) {}
    record View(String first, Field self, Field opponent, List<Piece> hand) {}

    private record Side(Field field, List<Piece> hand, List<Piece> pile) {}
    private final Side a, b;
    private final String first;

    Opening(BattleDeck host, BattleDeck guest, SecureRandom random) {
        first = random.nextBoolean() ? "A" : "B";
        a = deal(host, random);
        b = deal(guest, random);
    }

    private static Side deal(BattleDeck deck, SecureRandom random) {
        List<Piece> cards = new ArrayList<>(50);
        Piece buddy = null;
        for (var entry : deck.cards()) {
            for (int i = 0; i < entry.count(); i++) {
                Piece card = new Piece(entry.id(), i < entry.secretCount());
                // 1枚目がSEC優先。バディは山札から取り出し、ゲージは数値のみ。
                if (i == 0 && deck.buddy().equals(entry.id())) buddy = card;
                else cards.add(card);
            }
        }
        if (buddy == null || cards.size() != 49) throw new IllegalArgumentException("Invalid deck");
        Collections.shuffle(cards, random);
        var hand = List.copyOf(cards.subList(0, 6));
        var pile = List.copyOf(cards.subList(6, cards.size()));
        return new Side(new Field(deck.world(), buddy, 10, 2, hand.size(), pile.size()), hand, pile);
    }

    View view(boolean host) {
        Side self = host ? a : b;
        return new View(first, self.field, (host ? b : a).field, self.hand);
    }
}
