package com.example.buddywars.profile;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.core.io.Resource;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/** 既存カード一覧を正とし、任意の画像URLや存在しないカードIDを受け付けない。 */
@Component
public class ProfileCatalog {
    private static final String SECRET_SUFFIX = "#sec";
    private static final int MAX_KEY_LENGTH = 40;
    private final Map<String, JsonNode> cards = new HashMap<>();
    public ProfileCatalog(ObjectMapper mapper) throws IOException {
        Resource file = new FileSystemResource("src/main/resources/static/data/cards.json");
        Resource source = file.exists() ? file : new ClassPathResource("static/data/cards.json");
        try (InputStream in = source.getInputStream()) {
            for (JsonNode card : mapper.readTree(in)) cards.put(card.path("id").asText(), card);
        }
    }
    // A profile stores an artwork key. Existing unsuffixed IDs still mean normal art.
    // The card ID used by the game and deck remains unchanged.
    private JsonNode resolveArtCard(String key) {
        if (key == null || key.isBlank() || key.length() > MAX_KEY_LENGTH) return null;
        boolean secret = key.endsWith(SECRET_SUFFIX);
        String id = secret ? key.substring(0, key.length() - SECRET_SUFFIX.length()) : key;
        JsonNode card = cards.get(id);
        if (card == null) return null;
        JsonNode image = card.path(secret ? "secretImage" : "image");
        return image.isTextual() && !image.textValue().isBlank() ? card : null;
    }
    boolean validIcon(String key) {
        return key == null || resolveArtCard(key) != null;
    }
    boolean validBuddy(String key) {
        if (key == null) return true;
        JsonNode card = resolveArtCard(key);
        return card != null && "モンスター".equals(card.path("type").asText());
    }
}
