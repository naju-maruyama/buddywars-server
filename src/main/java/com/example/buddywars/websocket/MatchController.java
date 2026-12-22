package com.example.buddywars.websocket;

import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
public class MatchController {
    private final MatchStore store;
    public MatchController(MatchStore store){ this.store=store; }

    @GetMapping("/api/matches/me")
    public MatchStore.Page mine(Authentication user,@RequestParam(name="page",defaultValue="0") int page) {
        return store.history(user.getName(),page);
    }
}
