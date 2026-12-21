package com.example.buddywars.websocket;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ProbeRoomTest {
    final ProbeRoom room = new ProbeRoom("000001", new ProbeRoom.Seat("a", "赤"));
    final ProbeRoom.Seat b = new ProbeRoom.Seat("b", "青");

    boolean command(String key, String op, ProbeRoom.View v, long time) {
        return room.play(key, op, v.id(), v.revision(), time);
    }

    @Test void oneAnswerOnly() {
        assertFalse(room.join(room.a));
        assertTrue(room.join(b));
        assertFalse(room.join(new ProbeRoom.Seat("c", "緑")));
        var v = room.view("a", 1);
        assertFalse(command("b", "ATTACK", v, 2));
        assertFalse(room.play("a", "ATTACK", "stale", v.revision(), 2));
        assertTrue(command("a", "ATTACK", v, 2));
        var choice = room.view("b", 3);
        assertTrue(choice.mine());
        assertFalse(command("a", "PASS", choice, 4));
        assertTrue(command("b", "COUNTER", choice, 5));
        assertFalse(command("b", "COUNTER", choice, 6));
        var next = room.view("b", 7);
        assertEquals(1, next.resolved());
        assertTrue(command("b", "DIRECT", next, 8));
        assertEquals(2, room.view("a", 9).resolved());
        assertEquals("READY", room.view("a", 9).phase());
    }

    @Test void pauseAndDeadline() {
        room.join(b);
        assertTrue(command("a", "ATTACK", room.view("a", 0), 1000));
        room.disconnect("b", 13000);
        assertEquals(18000, room.view("a", 63000).choiceMs());
        assertEquals(70000, room.view("a", 63000).graceMs());
        assertFalse(room.tick(63000));
        room.resume("b", 63000);
        assertFalse(room.tick(80999));
        var old = room.view("b", 80999);
        assertFalse(command("b", "PASS", old, 81000));
        assertEquals(1, room.view("b", 81000).resolved());
        assertFalse(room.tick(81001));
    }

    @Test void eachDisconnectedSeatKeepsItsDeadline() {
        room.join(b);
        room.disconnect("a", 1000);
        room.disconnect("b", 4000);
        room.resume("a", 6000);
        assertTrue(room.paused());
        assertFalse(room.expired(123999));
        assertTrue(room.expired(124000));
    }
}
