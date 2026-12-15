package com.example.buddywars.deck;

import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.example.buddywars.deck.DeckDtos.DeckRequest;
import com.example.buddywars.deck.DeckDtos.DeckResponse;

/** マイデッキ（ログイン中のアカウントに保存したデッキ）のAPI。ログインしていないと 401 になる。 */
@RestController
@RequestMapping("/api/decks")
public class DeckController {

    private final DeckService deckService;

    public DeckController(DeckService deckService) {
        this.deckService = deckService;
    }

    @GetMapping
    public List<DeckResponse> list(Authentication authentication) {
        return deckService.list(authentication.getName());
    }

    @PostMapping
    public ResponseEntity<DeckResponse> create(Authentication authentication, @RequestBody DeckRequest request) {
        DeckResponse created = deckService.create(authentication.getName(), request);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @PutMapping("/{id}")
    public DeckResponse update(Authentication authentication, @PathVariable Long id,
                               @RequestBody DeckRequest request) {
        return deckService.update(authentication.getName(), id, request);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(Authentication authentication, @PathVariable Long id) {
        deckService.delete(authentication.getName(), id);
        return ResponseEntity.noContent().build();
    }
}
