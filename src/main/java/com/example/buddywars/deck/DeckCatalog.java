package com.example.buddywars.deck;

import java.io.IOException;
import java.io.InputStream;
import java.text.Normalizer;
import java.util.HashMap;
import java.util.Map;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/**
 * デッキ編成で使う正規カード定義。画面で配信する classpath の JSON と同じものを読む。
 * 保存ごとに読むため、静的ファイルを同期した際にも古い定義を保持しない。
 */
@Component
public class DeckCatalog {
    private static final String GENERIC = "ジェネリック";
    private final ObjectMapper mapper;

    public DeckCatalog(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    record CardDefinition(String world, String type, boolean hasSecret) {}

    record Snapshot(Map<String, String> deckWorlds, Map<String, CardDefinition> cards) {}

    Snapshot load() {
        Map<String, String> deckWorlds = new HashMap<>();
        Map<String, CardDefinition> cards = new HashMap<>();
        try {
            for (JsonNode deck : readArray("static/data/decks.json")) {
                String id = text(deck, "id");
                String world = text(deck, "world");
                if (id != null && world != null) {
                    deckWorlds.put(id, world);
                }
            }
            for (JsonNode card : readArray("static/data/cards.json")) {
                String id = text(card, "id");
                String world = text(card, "world");
                if (id != null && world != null) {
                    cards.put(id, new CardDefinition(world, text(card, "type"), text(card, "secretImage") != null));
                }
            }
        } catch (IOException e) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
                "カード・デッキ定義を読み込めません。静的ファイルの反映を確認してください");
        }
        return new Snapshot(Map.copyOf(deckWorlds), Map.copyOf(cards));
    }

    private JsonNode readArray(String path) throws IOException {
        try (InputStream in = new ClassPathResource(path).getInputStream()) {
            JsonNode root = mapper.readTree(in);
            if (root == null || !root.isArray()) {
                throw new IOException("Invalid catalog: " + path);
            }
            return root;
        }
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.path(field);
        return value.isTextual() && !value.textValue().isBlank() ? value.textValue() : null;
    }

    /** index-page.js の isCardAllowedForWorld と同じ、正規化した完全一致判定。 */
    static boolean isCardAllowedForWorld(String cardWorld, String deckWorld) {
        if (cardWorld == null || deckWorld == null) return false;
        String target = normalize(deckWorld);
        if (target.isEmpty() || target.contains("/")) return false;

        for (String token : normalize(cardWorld).split("/")) {
            String world = token.strip();
            if (GENERIC.equals(world) || target.equals(world)) return true;
        }
        return false;
    }

    private static String normalize(String value) {
        return Normalizer.normalize(value, Normalizer.Form.NFKC).strip();
    }
}
