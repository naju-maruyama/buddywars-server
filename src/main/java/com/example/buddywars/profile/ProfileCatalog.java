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
    private final Map<String, JsonNode> cards = new HashMap<>();
    public ProfileCatalog(ObjectMapper mapper) throws IOException {
        Resource file = new FileSystemResource("src/main/resources/static/data/cards.json");
        Resource source = file.exists() ? file : new ClassPathResource("static/data/cards.json");
        try (InputStream in = source.getInputStream()) {
            for (JsonNode card : mapper.readTree(in)) cards.put(card.path("id").asText(), card);
        }
    }
    boolean validIcon(String id) {
        return id == null || (cards.containsKey(id) && !cards.get(id).path("image").asText().isBlank());
    }
    boolean validBuddy(String id) {
        return id == null || (validIcon(id) && "モンスター".equals(cards.get(id).path("type").asText()));
    }
}
