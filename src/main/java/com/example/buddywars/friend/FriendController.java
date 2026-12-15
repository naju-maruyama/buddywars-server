package com.example.buddywars.friend;

import java.util.Map;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/friends")
public class FriendController {
    private final FriendService service;
    public FriendController(FriendService service) {this.service=service;}
    public record Target(String publicId) {}
    @GetMapping
    public FriendService.Summary list(Authentication auth) {return service.list(auth.getName());}
    @GetMapping("/count")
    public Map<String,Long> count(Authentication auth) {return Map.of("incoming",service.countIncoming(auth.getName()));}
    @PostMapping(value="/requests",consumes=MediaType.APPLICATION_JSON_VALUE,headers="X-Buddy-Friend=1")
    public void request(Authentication auth,@RequestBody Target target) {service.request(auth.getName(),target==null?null:target.publicId());}
    @PostMapping(value="/relations/{id}/{action}",headers="X-Buddy-Friend=1")
    public void action(Authentication auth,@PathVariable UUID id,@PathVariable String action) {service.action(auth.getName(),id,action);}
    @PostMapping(value="/blocks",consumes=MediaType.APPLICATION_JSON_VALUE,headers="X-Buddy-Friend=1")
    public void block(Authentication auth,@RequestBody Target target) {service.block(auth.getName(),target==null?null:target.publicId());}
    @DeleteMapping(value="/blocks/{id}",headers="X-Buddy-Friend=1")
    public void unblock(Authentication auth,@PathVariable UUID id) {service.unblock(auth.getName(),id);}
}
