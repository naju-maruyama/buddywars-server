package com.example.buddywars.websocket;

import com.example.buddywars.auth.AuthController;
import com.example.buddywars.config.SecurityConfig;
import com.example.buddywars.config.WebConfig;
import com.example.buddywars.profile.ProfileService;
import com.example.buddywars.user.UserRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.*;
import java.net.http.*;
import java.time.Duration;
import java.util.concurrent.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.autoconfigure.jdbc.DataSourceAutoConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.*;
import org.springframework.security.core.userdetails.*;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@SpringBootTest(classes=ProbeSocketTest.App.class, webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties={"server.address=127.0.0.1","server.servlet.session.cookie.secure=false"})
class ProbeSocketTest {
    @Configuration(proxyBeanMethods=false)
    @EnableAutoConfiguration(exclude=DataSourceAutoConfiguration.class)
    @Import({WebConfig.class,SecurityConfig.class,AuthController.class,WebSocketConfig.class,ProbeSocket.class})
    static class App {
        @Bean UserDetailsService accounts(PasswordEncoder encoder) {
            var users = new InMemoryUserDetailsManager();
            for (String name : new String[]{"alpha","bravo","third"}) {
                users.createUser(User.withUsername(name).password(encoder.encode("only-for-tests")).roles("USER").build());
            }
            return users;
        }
    }

    @LocalServerPort int port;
    @MockitoBean UserRepository users;
    @MockitoBean ProfileService profiles;
    @Autowired ObjectMapper json;
    String origin;
    @BeforeEach void prepare() {
        origin = "http://127.0.0.1:" + port;
        when(profiles.me(anyString())).thenAnswer(inv -> new ProfileService.MyProfile(
                new ProfileService.PublicProfile("id", "Player-" + inv.getArgument(0), null,null,null,null,null),
                false, 0, null));
    }

    class Client implements WebSocket.Listener {
        final HttpClient http = HttpClient.newBuilder().cookieHandler(new CookieManager(null,CookiePolicy.ACCEPT_ALL))
                .connectTimeout(Duration.ofSeconds(5)).build();
        final BlockingQueue<String> incoming = new LinkedBlockingQueue<>();
        final CompletableFuture<Integer> closed = new CompletableFuture<>();
        WebSocket ws;

        void post(String path, String body) throws Exception {
            var token = json.readTree(http.send(HttpRequest.newBuilder(URI.create(origin+"/api/csrf")).build(),
                    HttpResponse.BodyHandlers.ofString()).body());
            var req = HttpRequest.newBuilder(URI.create(origin+path))
                    .header(token.get("headerName").asText(), token.get("token").asText())
                    .header("Content-Type","application/x-www-form-urlencoded")
                    .POST(HttpRequest.BodyPublishers.ofString(body)).build();
            assertEquals(200, http.send(req, HttpResponse.BodyHandlers.discarding()).statusCode());
        }
        void login(String name) throws Exception { post("/api/login","username="+name+"&password=only-for-tests"); }
        void open(String from) {
            ws = http.newWebSocketBuilder().header("Origin", from)
                    .buildAsync(URI.create("ws://127.0.0.1:"+port+"/api/ws"), this).orTimeout(6,TimeUnit.SECONDS).join();
        }
        @Override public CompletionStage<?> onText(WebSocket socket, CharSequence text, boolean last) {
            incoming.add(text.toString());
            socket.request(1);
            return null;
        }
        @Override public CompletionStage<?> onClose(WebSocket socket, int status, String reason) {
            closed.complete(status);
            return null;
        }
        JsonNode read() throws Exception {
            while (true) {
                String msg = incoming.poll(5,TimeUnit.SECONDS);
                assertNotNull(msg,"No state received");
                JsonNode data = json.readTree(msg);
                if (!data.path("heartbeat").asBoolean()) return data.path("room");
            }
        }
        void send(String op, JsonNode room) {
            var payload = json.createObjectNode().put("op",op);
            if (room != null) payload.put("code",room.path("code").asText())
                    .put("id",room.path("id").asText()).put("revision",room.path("revision").asLong());
            ws.sendText(payload.toString(),true).join();
        }
    }

    @Test void reloadWhileChoosing() throws Exception {
        var a = new Client();
        var b = new Client();
        a.login("alpha");
        b.login("bravo");
        a.open(origin); b.open(origin);
        a.read(); b.read();
        a.send("CREATE", null);
        b.send("JOIN", a.read());
        var ready = a.read();
        b.read();
        a.send("ATTACK",ready);
        a.read();
        var old = b.read();
        b.ws.sendClose(1000,"reload").join();
        assertEquals("PAUSED", a.read().path("phase").asText());
        b.open(origin);
        var restored = b.read();
        assertEquals("CHOICE", restored.path("phase").asText());
        assertTrue(restored.path("mine").asBoolean());
        assertTrue(restored.path("choiceMs").asLong() <= old.path("choiceMs").asLong());
        assertEquals(restored.get("revision"), a.read().get("revision"));
        b.send("COUNTER",old);
        assertEquals("CHOICE", b.read().path("phase").asText());
        b.send("COUNTER",restored);
        assertEquals(1, a.read().path("resolved").asInt());
        b.send("LEAVE",b.read());
        assertTrue(a.read().isNull());
        assertTrue(b.read().isNull());
        a.ws.sendClose(1000,"done").join();
        b.ws.sendClose(1000,"done").join();
    }

    @Test void twoUsersAndSessionLifecycle() throws Exception {
        var a = new Client();
        var b = new Client();
        assertThrows(CompletionException.class, () -> a.open(origin));
        a.login("alpha");
        b.login("bravo");
        assertThrows(CompletionException.class, () -> a.open("https://other.invalid"));
        a.open(origin);
        b.open(origin);
        a.read(); b.read();
        a.send("CREATE", null);
        var first = a.read();
        assertTrue(first.path("code").asText().matches("[0-9]{6}"));
        b.send("JOIN", first);
        var joined = a.read();
        assertEquals(joined.get("revision"), b.read().get("revision"));
        a.send("ATTACK", joined);
        assertFalse(a.read().get("mine").asBoolean());
        var choice = b.read();
        assertTrue(choice.get("mine").asBoolean());
        b.send("PASS", choice);
        b.send("PASS", choice);
        assertEquals(1, a.read().get("resolved").asInt());
        assertEquals(b.read().get("revision"),b.read().get("revision"));
        b.post("/api/logout","");
        int status = b.closed.get(5,TimeUnit.SECONDS);
        assertTrue(status == 1008 || status == 4401, "Expected session invalidation, got " + status);
        assertThrows(CompletionException.class, () -> b.open(origin));
        var paused = a.read();
        assertEquals("PAUSED",paused.path("phase").asText());
        a.send("LEAVE",paused);
        assertTrue(a.read().isNull());
        a.ws.sendClose(1000,"done").join();
    }
}
