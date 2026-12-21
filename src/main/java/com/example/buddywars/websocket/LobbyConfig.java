package com.example.buddywars.websocket;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.*;

@Configuration
public class LobbyConfig implements WebSocketConfigurer {
    private final LobbySocket lobby;

    public LobbyConfig(LobbySocket lobby) { this.lobby = lobby; }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(lobby, "/api/lobby").addInterceptors(WebSocketConfig.sessionGate());
    }
}
