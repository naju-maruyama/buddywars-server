package com.example.buddywars.websocket;

import java.util.Map;
import jakarta.servlet.http.HttpSession;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.server.*;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.config.annotation.*;
import org.springframework.web.socket.server.HandshakeInterceptor;

@Configuration
@EnableWebSocket
@EnableScheduling
public class WebSocketConfig implements WebSocketConfigurer {
    private final ProbeSocket socket;

    public WebSocketConfig(ProbeSocket socket) { this.socket = socket; }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        // /api/** は SecurityConfig でログイン必須。既定の同一オリジン制限も維持する。
        registry.addHandler(socket, "/api/ws").addInterceptors(sessionGate());
    }

    static HandshakeInterceptor sessionGate() {
        return new HandshakeInterceptor() {
            @Override
            public boolean beforeHandshake(ServerHttpRequest request, ServerHttpResponse response,
                                           WebSocketHandler handler, Map<String,Object> attrs) {
                if (!(request instanceof ServletServerHttpRequest servlet)
                        || request.getPrincipal() == null || request.getHeaders().getOrigin() == null) {
                    return false;
                }
                HttpSession http = servlet.getServletRequest().getSession(false);
                if (http == null) return false;
                attrs.put("http", http);
                attrs.put("sessionId", http.getId());
                return true;
            }

            @Override
            public void afterHandshake(ServerHttpRequest request, ServerHttpResponse response,
                                       WebSocketHandler handler, Exception error) {}
        };
    }
}
