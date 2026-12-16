package com.example.buddywars.config;

import com.example.buddywars.auth.AuthController;
import com.example.buddywars.deck.DeckController;
import com.example.buddywars.deck.DeckService;
import com.example.buddywars.friend.FriendController;
import com.example.buddywars.friend.FriendService;
import com.example.buddywars.profile.ProfileController;
import com.example.buddywars.profile.ProfileService;
import com.example.buddywars.user.UserRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WebMvcTest({AuthController.class, DeckController.class, ProfileController.class, FriendController.class})
@Import({SecurityConfig.class, WebConfig.class, SecurityFlowTest.TestUsers.class})
class SecurityFlowTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @MockitoBean UserRepository users;
    @MockitoBean ProfileService profiles;
    @MockitoBean FriendService friends;
    @MockitoBean DeckService decks;

    @TestConfiguration
    static class TestUsers {
        @Bean
        UserDetailsService testUserDetails(PasswordEncoder encoder) {
            return new InMemoryUserDetailsManager(User.withUsername("testplayer")
                .password(encoder.encode("test-only-password")).roles("USER").build());
        }
    }

    record Token(MockHttpSession session, String header, String value) {}
    Token token(MockHttpSession session) throws Exception {
        var request = get("/api/csrf");
        if (session != null) request.session(session);
        MvcResult res = mvc.perform(request)
            .andExpect(status().isOk())
            .andExpect(header().string("Cache-Control", "no-store"))
            .andReturn();
        JsonNode body = json.readTree(res.getResponse().getContentAsString());
        return new Token((MockHttpSession) res.getRequest().getSession(false),
            body.get("headerName").asText(), body.get("token").asText());
    }

    @Test
    void protectedEndpointsRejectMissingTokenOrAnonymousUser() throws Exception {
        mvc.perform(get("/api/me")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/login").param("username", "testplayer")
            .param("password", "test-only-password")).andExpect(status().isForbidden());
        mvc.perform(post("/api/register").contentType("application/json")
            .content("{}")).andExpect(status().isForbidden());
        Token t = token(null);
        mvc.perform(delete("/api/decks/1").session(t.session()).header(t.header(), "invalid"))
            .andExpect(status().isForbidden());
        mvc.perform(delete("/api/decks/1").session(t.session()).header(t.header(), t.value()))
            .andExpect(status().isUnauthorized());
        verifyNoInteractions(decks);
    }

    @Test
    void registrationRequiresValidToken() throws Exception {
        Token t = token(null);
        mvc.perform(post("/api/register").session(t.session()).header(t.header(), t.value())
            .contentType("application/json")
            .content("{\"username\":\"newplayer\",\"password\":\"test-only-password\"}"))
            .andExpect(status().isCreated());
        verify(profiles).register(eq("newplayer"), anyString());
    }

    @Test
    void loginRefreshesSessionAndTokenAndLogoutInvalidatesSession() throws Exception {
        Token t = token(null);
        String previousSessionId = t.session().getId();
        MvcResult login = mvc.perform(post("/api/login").session(t.session())
            .header(t.header(), t.value()).param("username", "testplayer")
            .param("password", "test-only-password"))
            .andExpect(status().isOk()).andReturn();
        MockHttpSession loggedIn = (MockHttpSession) login.getRequest().getSession(false);
        assertNotEquals(previousSessionId, loggedIn.getId());
        mvc.perform(get("/api/me").session(loggedIn))
            .andExpect(status().isOk()).andExpect(jsonPath("$.username").value("testplayer"));

        mvc.perform(delete("/api/decks/1").session(loggedIn).header(t.header(), t.value()))
            .andExpect(status().isForbidden());
        mvc.perform(post("/api/logout").session(loggedIn)).andExpect(status().isForbidden());
        mvc.perform(get("/api/logout").session(loggedIn));
        mvc.perform(get("/api/me").session(loggedIn)).andExpect(status().isOk());

        Token fresh = token(loggedIn);
        mvc.perform(delete("/api/decks/1").session(loggedIn).header(fresh.header(), fresh.value()))
            .andExpect(status().isNoContent());
        verify(decks).delete("testplayer", 1L);

        mvc.perform(put("/api/profiles/me").session(loggedIn).header("X-Buddy-Profile","1")
            .contentType("application/json").content("{}")).andExpect(status().isForbidden());
        mvc.perform(post("/api/friends/requests").session(loggedIn).header("X-Buddy-Friend","1")
            .contentType("application/json").content("{}")).andExpect(status().isForbidden());
        verifyNoInteractions(profiles, friends);
        mvc.perform(put("/api/profiles/me").session(loggedIn).header("X-Buddy-Profile","1")
            .header(fresh.header(), fresh.value()).contentType("application/json").content("{}"))
            .andExpect(status().isOk());
        verify(profiles).update(eq("testplayer"), any(ProfileService.UpdateRequest.class));
        mvc.perform(post("/api/friends/requests").session(loggedIn).header("X-Buddy-Friend","1")
            .header(fresh.header(), fresh.value()).contentType("application/json")
            .content("{\"publicId\":\"BW-0123456789ABCDEF\"}")).andExpect(status().isOk());
        verify(friends).request("testplayer","BW-0123456789ABCDEF");

        mvc.perform(post("/api/logout").session(loggedIn).header(fresh.header(), fresh.value()))
            .andExpect(status().isOk()).andExpect(cookie().maxAge("JSESSIONID", 0));
        assertTrue(loggedIn.isInvalid());
        mvc.perform(get("/api/me")).andExpect(status().isUnauthorized());
    }

    @Test
    void onlyMediaResourcesAreCachedAndRangeRequestsStillWork() throws Exception {
        for (String kind : new String[]{"image", "video", "audio"}) {
            mvc.perform(get("/" + kind + "/__cacheprobe__.txt"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", containsString("max-age=3600")))
                .andExpect(header().string("Cache-Control", containsString("private")));
        }
        mvc.perform(get("/video/__cacheprobe__.txt").header("Range", "bytes=0-3"))
            .andExpect(status().isPartialContent())
            .andExpect(content().string("budd"));

        // HTMLや個人情報などの従来のキャッシュ方針は維持する。
        mvc.perform(get("/start.html"))
            .andExpect(status().isOk())
            .andExpect(header().string("Cache-Control", containsString("no-cache")));
        mvc.perform(get("/api/csrf"))
            .andExpect(status().isOk())
            .andExpect(header().string("Cache-Control", containsString("no-store")));
    }
}
