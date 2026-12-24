# Design Video Conferencing (Zoom / Google Meet)

> Real-time group video calling — the architecture behind Zoom and Google Meet

**Difficulty:** ⭐⭐⭐⭐⭐ · **Builds on:** [WebSockets & Real-Time](../../Level-03-Communication/06-WebSockets-and-Realtime/README.md), [Network Protocols](../../Level-00-Foundations/04-Network-Protocols/README.md)

---

## 1. 🎯 Problem & Scope

Video conferencing is one of the hardest distributed systems problems in consumer software. Unlike [one-way live streaming](../25-Live-Streaming/README.md) where a broadcaster pushes to many passive viewers, a video call is fully bidirectional — every participant is simultaneously a sender and a receiver. Add in NAT firewalls, heterogeneous devices (mobile, desktop, browser), wildly varying network conditions, and the brutal requirement of sub-150 ms latency, and you have a genuinely difficult engineering challenge.

**What we are designing:**

- Group video and audio calls with up to 50 active participants
- Screen sharing
- Chat messages within a call
- Recording and playback
- Works across browsers (via WebRTC), native iOS/Android, and desktop apps

**What we are NOT designing:**

- Webinar-style broadcasts with thousands of viewers (that is closer to live streaming)
- End-to-end encrypted enterprise compliance features (Zoom for Government, etc.)
- AI features like real-time transcription (interesting but a separate deep dive)

---

## 2. 📋 Requirements

### Functional

1. Users can create or join a meeting room with a unique room ID
2. Participants can send and receive audio/video in real time
3. Any participant can share their screen
4. Text chat within a meeting
5. Host controls — mute others, remove participants, lock the room
6. Record a meeting to cloud storage; recordings available for playback within minutes of the call ending
7. Works in modern browsers without plugins, plus native iOS/Android/desktop clients

### Non-Functional

| Property | Target |
|---|---|
| Latency (glass-to-glass) | < 150 ms |
| Audio/video uptime | 99.99% |
| Max active senders per room | 50 (viewers can be up to 500 in webinar mode) |
| Packet loss resilience | Graceful degradation up to 5% loss |
| Startup time (join to first frame) | < 2 s |
| Security | DTLS-SRTP encryption for all media |

---

## 3. 🧮 Capacity Estimation

**Scale anchor:** Zoom reported 300 million daily meeting participants at peak (April 2020).

### Bandwidth per call

A single HD (720p) video stream at typical encoding:

```
720p video:  ~2.5 Mbps
Audio:       ~50 Kbps
Total/stream: ~2.55 Mbps ≈ 2.5 Mbps (rounded)
```

For a **10-person call** using an SFU topology (each sender uploads once, SFU forwards):

```
Each participant uploads:  1 stream × 2.5 Mbps  =  2.5 Mbps  (upload)
Each participant receives:  9 streams × 2.5 Mbps = 22.5 Mbps  (download)

SFU ingress  (from all 10): 10 × 2.5 Mbps = 25 Mbps
SFU egress   (to all 10):   10 × 9 × 2.5 Mbps = 225 Mbps
Total SFU bandwidth for this one call: 250 Mbps
```

With simulcast (three quality layers: 360p / 720p / 1080p), a sender uploads roughly:

```
360p:  ~0.5 Mbps
720p:  ~2.5 Mbps
1080p: ~5.0 Mbps
Total upload per sender: ~8 Mbps
```

The SFU only forwards the layer each subscriber's bandwidth can sustain — so most subscribers still only receive 2.5 Mbps.

### Daily traffic

```
300 M daily participants
Average meeting: 45 min = 0.75 h
Average participants per meeting: 5
Unique meetings/day: 300M / 5 = 60 M

Peak concurrency (assume 10% of daily meetings overlap at peak):
  60 M × 0.1 = 6 M concurrent meetings
  6 M meetings × 5 participants × 2.5 Mbps SFU ingress = 75 Tbps peak ingress

That is an enormous number — hence Zoom and Google operate
their own global media server fleets and colocation.
```

### Storage (recordings)

```
1 recording/hr at 720p ≈ 1.5 GB
If 5% of meetings are recorded: 60 M × 0.05 = 3 M recordings/day
3 M × 1.5 GB = 4.5 PB/day  →  needs S3-scale object storage + aggressive tiering
```

---

## 4. 🔌 API Design

### Signaling REST endpoints

```http
POST /v1/rooms
Body: { "host_user_id": "u_123", "settings": { "max_participants": 20 } }
Response: { "room_id": "r_abc", "join_token": "jwt...", "region": "us-east-1" }

GET /v1/rooms/{room_id}
Response: { "room_id": "r_abc", "participant_count": 4, "state": "active" }

DELETE /v1/rooms/{room_id}/participants/{user_id}   # host kick
```

### WebSocket signaling messages (JSON over WS)

```jsonc
// Client → Server: join a room
{ "type": "join", "room_id": "r_abc", "token": "jwt..." }

// Client → Server: SDP offer (WebRTC negotiation)
{ "type": "sdp_offer", "to": "sfu", "sdp": "v=0\r\no=- ..." }

// Server → Client: SDP answer from SFU
{ "type": "sdp_answer", "sdp": "v=0\r\no=- ..." }

// Client → Server: ICE candidate
{ "type": "ice_candidate", "candidate": "candidate:... udp ..." }

// Server → Client: participant joined/left events
{ "type": "participant_joined", "user_id": "u_456", "display_name": "Alice" }
{ "type": "participant_left",   "user_id": "u_456" }

// Client → Server: chat message
{ "type": "chat", "body": "Hello everyone!" }
```

---

## 5. 🗄️ Data Model

```mermaid
erDiagram
    USER {
        string user_id PK
        string display_name
        string email
        timestamp created_at
    }
    ROOM {
        string room_id PK
        string host_user_id FK
        string state
        timestamp started_at
        timestamp ended_at
        string region
    }
    PARTICIPANT {
        string participant_id PK
        string room_id FK
        string user_id FK
        timestamp joined_at
        timestamp left_at
        string role
    }
    RECORDING {
        string recording_id PK
        string room_id FK
        string s3_key
        int duration_seconds
        string transcode_status
        timestamp created_at
    }
    USER ||--o{ PARTICIPANT : attends
    ROOM ||--o{ PARTICIPANT : has
    ROOM ||--o{ RECORDING : generates
```

*Caption: ROOM is the hub; participants link users to rooms, and recordings hang off a room, while the media itself never appears in this relational model.*

**Storage justifications:**

| Store | What | Why |
|---|---|---|
| PostgreSQL | Users, Rooms, Participants, Recordings metadata | Relational integrity, low write rate, needs ACID |
| Redis | Active room state, participant presence, ICE candidate relay | Sub-millisecond reads, TTL-based cleanup |
| S3 / GCS | Raw recording chunks, transcoded MP4 files | Cheap at petabyte scale, CDN-friendly |
| Cassandra / DynamoDB | Chat messages (append-only, high write volume) | Wide-column scales horizontally for time-series writes |
| InfluxDB / Prometheus | Per-stream QoS metrics (jitter, loss, bitrate) | Time-series purpose-built, not relational |

**Media is never stored in a database.** It flows through SFU memory buffers and is written directly to [object storage](../../Level-02-Data-Layer/09-Object-Storage/README.md) during recording.

---

## 6. 🏗️ High-Level Architecture

```mermaid
flowchart TD
    subgraph Clients
        CA["Client A<br/>(Chrome / iOS)"]
        CB["Client B<br/>(Android)"]
        CC["Client C<br/>(Desktop App)"]
    end

    subgraph Edge["Edge / CDN"]
        TURN["TURN Relay<br/>Server"]
        STUN["STUN Server<br/>(coturn)"]
    end

    subgraph SignalingPlane["Signaling Plane"]
        LB["Load Balancer<br/>(L7 / WebSocket)"]
        SIG1["Signaling Server 1<br/>(Node.js / WS)"]
        SIG2["Signaling Server 2<br/>(Node.js / WS)"]
        REDIS["Redis<br/>(room state, presence,<br/>Pub/Sub events)"]
    end

    subgraph MediaPlane["Media Plane — Region us-east-1"]
        SFU["SFU Cluster<br/>(mediasoup / Janus)"]
        BWE["BWE & Simulcast<br/>Layer Selector"]
        REC["Recording Worker<br/>(ffmpeg pipeline)"]
    end

    subgraph Storage["Storage"]
        PG[("PostgreSQL<br/>(rooms, users)")]
        S3[("S3<br/>(recordings)")]
        CASS[("Cassandra<br/>(chat)")]
    end

    subgraph CDN2["Playback CDN"]
        CDNEDGE["CloudFront / Fastly"]
    end

    CA -- "1 HTTPS REST: create room" --> LB
    LB --> SIG1
    SIG1 -- "2 return room_id + region + JWT" --> CA

    CA -- "3 WebSocket connect" --> LB
    CB -- "3 WebSocket connect" --> LB
    CC -- "3 WebSocket connect" --> LB
    LB --> SIG2
    SIG1 <--> REDIS
    SIG2 <--> REDIS

    CA -- "4 STUN: discover public IP" --> STUN
    CA -- "5 SDP offer/answer via WS" --> SIG1
    SIG1 -- "relay SDP to SFU" --> SFU

    CA -- "6 DTLS-SRTP media (UDP)" --> SFU
    CB -- "6 DTLS-SRTP media (UDP)" --> SFU
    CC -- "6 DTLS-SRTP media (UDP)" --> SFU

    SFU --> BWE
    BWE -- "forward selected layer" --> CA
    BWE -- "forward selected layer" --> CB
    BWE -- "forward selected layer" --> CC

    CA -. "UDP blocked: TURN relay" .-> TURN
    TURN -. "relay to SFU" .-> SFU

    SFU -- "7 raw RTP chunks" --> REC
    REC -- "8 MP4 upload" --> S3
    S3 --> CDNEDGE

    SIG1 --> PG
    SIG1 --> CASS

    style CA fill:#dbeafe,color:#000
    style CB fill:#dbeafe,color:#000
    style CC fill:#dbeafe,color:#000
    style SFU fill:#fef9c3,color:#000
    style BWE fill:#fef9c3,color:#000
    style REC fill:#fef9c3,color:#000
    style REDIS fill:#fee2e2,color:#000
    style PG fill:#dcfce7,color:#000
    style S3 fill:#dcfce7,color:#000
    style CASS fill:#dcfce7,color:#000
    style TURN fill:#f3e8ff,color:#000
    style STUN fill:#f3e8ff,color:#000
```

*Caption: Signaling over WebSocket and media over UDP to the SFU are separate planes; TURN is only a fallback path, and recording taps the SFU off the real-time path.*

**Numbered walk-through:**

1. **Room creation** — Client A calls `POST /v1/rooms` via HTTPS. The signaling service picks the closest media region (lowest RTT) and stores the room in PostgreSQL. Returns a `room_id` and a short-lived [JWT](../../Level-03-Communication/08-Authentication-and-Authorization/README.md).
2. **Region assignment** — The reply names the region, and the JWT encodes which SFU cluster to connect to. All participants in the same meeting are routed to the same regional SFU cluster.
3. **WebSocket connection** — Every client opens a persistent WebSocket to the signaling [load balancer](../../Level-01-Building-Blocks/02-Load-Balancing/README.md). Signaling servers are [stateless](../../Level-01-Building-Blocks/07-Stateless-vs-Stateful/README.md); room state and participant lists live in Redis, and events travel between the servers over Redis Pub/Sub, so any signaling server can handle any client.
4. **NAT discovery** — Before connecting to the SFU, each client does a STUN binding request to learn its public IP:port.
5. **WebRTC negotiation (SDP)** — Clients send SDP offers through the WebSocket signaling channel. The signaling server relays them to the SFU, which responds with an SDP answer. ICE candidate exchange follows.
6. **Media flows** — Once ICE completes, encrypted RTP/RTCP flows directly over UDP between each client and the SFU. The SFU's bandwidth estimator selects the right simulcast layer for each subscriber. If UDP is blocked, the TURN relay kicks in as fallback.
7. **Recording capture** — A recording worker taps the RTP stream on the SFU side, segments it, and muxes audio+video into MP4 using ffmpeg.
8. **Playback** — Completed recordings are uploaded to S3 and served via a CDN for low-latency playback worldwide.

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: How a Video Call Finds Its Way

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Bonus-Real-World-Architectures/30-Video-Conferencing/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Joining a call.** Client A wants to join a call that B is already in. The call uses an SFU, a media server that receives each video once and forwards it.

1. **A joins the room.** A opens a WebSocket to the signaling server and asks to join. This connection stays open for short messages.
2. **What is my address?** At home, A sits behind a router and does not know the address that the internet sees. The STUN server tells it.
3. **A makes an offer.** The offer says which video formats A can use, how it encrypts, and where it can be reached. The signaling server passes it on.
4. **The SFU answers.** The answer takes the same way back. Now A and the SFU know everything they need about each other.
5. **The camera is on.** The video goes straight to the SFU as fast UDP packets. The signaling server never sees a single picture.
6. **B and A see each other.** The SFU forwards A’s video to B, and B’s video to A. It only passes the packets on and does not decode them.

*A has an open connection to the signaling server. Why not send the video through it?* That connection repeats every lost packet and holds back all later ones. For text this is right, but a picture that comes too late is useless. Video is also far heavier than a few short messages, so it gets its own servers and the shortest way.

**A strict firewall.** A sits in an office. The call is set up, and A tries to send its video to the SFU, the media server. Video normally travels as UDP packets.

1. **The direct way fails.** The office firewall lets no UDP packets out. But ICE, the part of the app that looks for a way, has more ways on its list.
2. **A asks for a relay.** The TURN server is the last way on the list. A reaches it over TCP, which this firewall allows, and gets an address for the call.
3. **The video takes a detour.** All sound and video of A go through the relay, for the whole call. B sees A as usual.
4. **The way back is the same.** B’s video also reaches A only through the relay. So the relay has to carry the call in both directions.

*TURN works almost everywhere. Why not use it for every call?* The relay must carry the full video of everyone who uses it, and that costs a lot of bandwidth. Each packet also takes a longer way. So the direct way is tried first. Typically only 10 to 15% of calls need TURN.

**One weak connection.** A’s camera is on. C sits in an office, but B is in a train and has only a weak connection. The SFU is the media server between them.

1. **A sends three sizes.** A sends the same video in three sizes: 360p, 720p and 1080p. They need about 0.5, 2.5 and 5 Mbps (megabits per second). This is called simulcast.
2. **Reports from the viewers.** B and C keep telling the SFU how much their connections can carry right now.
3. **Each viewer gets one size.** B gets the small picture and C gets a sharp one. Nobody has to wait for the weakest connection.
4. **B’s connection gets better.** The SFU now forwards other packets to B, and the picture becomes sharp. A still sends the same three sizes.

*Three sizes cost A a lot more upload. Why is it worth it?* Without them A could send only one size: too big for B or too small for C. The other way would be a server that decodes the video and makes a new one for each viewer, which needs far more computing power. Here the SFU only has to choose.

</details>

<!-- flow:end -->

---

## 7. 🔬 Deep Dives

### 7.1 WebRTC — Offer/Answer and ICE

WebRTC is the open standard that makes browser-based video calling possible without plugins. It handles codec negotiation, encryption, and transport — but not signaling (that is your WebSocket channel).

**SDP offer/answer exchange:**

```mermaid
sequenceDiagram
    participant Alice as Alice (Browser)
    participant Sig as Signaling Server
    participant SFU as SFU

    Alice->>Alice: getUserMedia() → camera/mic track
    Alice->>Alice: createOffer() → SDP offer
    Alice->>Sig: send {type: sdp_offer, sdp: "..."}
    Sig->>SFU: relay SDP offer
    SFU->>SFU: createAnswer() → SDP answer
    SFU->>Sig: send {type: sdp_answer, sdp: "..."}
    Sig->>Alice: relay SDP answer
    Alice->>Alice: setRemoteDescription<br/>(answer)
    Note over Alice,SFU: ICE candidate exchange begins

    loop ICE trickle
        Alice->>Sig: {type: ice_candidate, candidate: "..."}
        Sig->>SFU: relay candidate
        SFU->>Sig: {type: ice_candidate, candidate: "..."}
        Sig->>Alice: relay candidate
    end

    Alice->>SFU: DTLS handshake (UDP)
    Note over Alice,SFU: SRTP media flowing
```

**SDP** (Session Description Protocol) is a text blob that describes codecs (VP8, H.264, Opus), encryption fingerprints, and candidate transport addresses. You do not parse SDP yourself — the browser's WebRTC engine does.

**ICE** (Interactive Connectivity Establishment) gathers a list of candidate address pairs and tries them in priority order: host → server-reflexive (via STUN) → relayed (via TURN). The first pair that succeeds wins.

### 7.2 Topology Trade-offs — Mesh vs SFU vs MCU

This is the most architecturally important decision in video conferencing.

```mermaid
flowchart LR
    subgraph Mesh["MESH (P2P)<br/>N=4 peers"]
        direction TB
        MA["Peer A"] <--> MB["Peer B"]
        MA <--> MC["Peer C"]
        MA <--> MD["Peer D"]
        MB <--> MC
        MB <--> MD
        MC <--> MD
    end

    subgraph SFU_box["SFU — Selective Forwarding Unit<br/>N=4 peers"]
        direction TB
        SA["Peer A"] --> SFUSRV["SFU<br/>(no decode)"]
        SB["Peer B"] --> SFUSRV
        SC["Peer C"] --> SFUSRV
        SD["Peer D"] --> SFUSRV
        SFUSRV --> SA
        SFUSRV --> SB
        SFUSRV --> SC
        SFUSRV --> SD
    end

    subgraph MCU_box["MCU — Multipoint Control Unit<br/>N=4 peers"]
        direction TB
        XA["Peer A"] --> MCUSRV["MCU<br/>(decode + mix + encode)"]
        XB["Peer B"] --> MCUSRV
        XC["Peer C"] --> MCUSRV
        XD["Peer D"] --> MCUSRV
        MCUSRV -->|"1 composite stream"| XA
        MCUSRV -->|"1 composite stream"| XB
        MCUSRV -->|"1 composite stream"| XC
        MCUSRV -->|"1 composite stream"| XD
    end

    style SFUSRV fill:#fef9c3,color:#000
    style MCUSRV fill:#fee2e2,color:#000
    style MA fill:#dbeafe,color:#000
    style MB fill:#dbeafe,color:#000
    style MC fill:#dbeafe,color:#000
    style MD fill:#dbeafe,color:#000
    style SA fill:#dbeafe,color:#000
    style SB fill:#dbeafe,color:#000
    style SC fill:#dbeafe,color:#000
    style SD fill:#dbeafe,color:#000
    style XA fill:#dbeafe,color:#000
    style XB fill:#dbeafe,color:#000
    style XC fill:#dbeafe,color:#000
    style XD fill:#dbeafe,color:#000
```

*Caption: A mesh needs a connection between every pair of peers, an SFU needs one upload per peer and forwards without decoding, and an MCU decodes everything and sends each peer a single mixed stream.*

| | Mesh (P2P) | SFU | MCU |
|---|---|---|---|
| Server compute | None | Low (forward packets, no decode) | Very High (decode + mix + encode) |
| Client upload bandwidth | Send N-1 copies | Send once | Send once |
| Client download bandwidth | Receive N-1 streams | Receive N-1 streams | Receive 1 composite stream |
| Latency | Lowest (direct) | Low (one server hop) | Higher (encode delay) |
| Scales to 50+ users? | No — O(N²) connections | Yes | Limited by CPU cost |
| Bandwidth-adaptive per subscriber | Hard | Easy (simulcast layer swap) | No (re-encode needed) |

**Why SFU wins for group calls:**

- Each sender uploads one set of simulcast layers — regardless of how many subscribers there are.
- The SFU forwards RTP packets without decoding them, so the computational cost is proportional to throughput, not to participant count squared.
- The SFU can swap which simulcast layer it forwards to each subscriber quickly, based on their bandwidth estimate — no re-encoding required.
- Mesh breaks down above 3–4 participants because client upload bandwidth is finite and you cannot upload separate streams to 49 other peers.
- MCU can support low-bandwidth receivers (they get one pre-mixed stream) but at enormous CPU cost per room. A 1080p MCU encode easily takes a full CPU core per room. At 6 million concurrent rooms, that is impractical.

**Open-source SFU implementations:** mediasoup (Node.js / C++), Janus Gateway, Pion (Go). Commercial: Twilio Programmable Video, Daily.co, Agora.

### 7.3 NAT Traversal — STUN, TURN, and ICE

Most devices sit behind NAT routers and do not have a public IP. WebRTC solves this with a layered approach:

```mermaid
flowchart TD
    subgraph Client["Client (behind NAT)"]
        PEER["WebRTC Peer<br/>Private: 192.168.1.5:50000"]
    end

    subgraph STUN_box["STUN Server (coturn)"]
        STUNNODE["STUN<br/>Sees: 203.0.113.7:50000<br/>Replies with public address"]
    end

    subgraph TURN_box["TURN Server (coturn)"]
        TURNNODE["TURN Relay<br/>Allocates: 203.0.113.8:60000<br/>Relays all packets"]
    end

    subgraph SFU_node["SFU (public IP)"]
        SFUN["SFU<br/>203.0.113.99:443"]
    end

    PEER -- "1 · Binding Request (UDP)" --> STUNNODE
    STUNNODE -- "2 · Binding Response: your public IP is 203.0.113.7:50000" --> PEER
    PEER -- "3 · Try direct UDP to SFU (host candidate)" --> SFUN
    PEER -- "4 · Try server-reflexive candidate (via STUN mapping)" --> SFUN
    PEER -- "5 · UDP blocked? Allocate TURN relay" --> TURNNODE
    TURNNODE -- "6 · All traffic relayed via TURN" --> SFUN

    style PEER fill:#dbeafe,color:#000
    style STUNNODE fill:#dcfce7,color:#000
    style TURNNODE fill:#fee2e2,color:#000
    style SFUN fill:#fef9c3,color:#000
```

*Caption: The client first learns its public address from STUN and tries a direct path, and falls back to relaying every packet through TURN only when a strict NAT or firewall blocks that.*

- **STUN** (Session Traversal Utilities for NAT): A tiny stateless server. Your client sends a UDP packet, STUN echoes back the source IP:port as seen from the internet. Cost: nearly zero.
- **TURN** (Traversal Using Relays around NAT): A relay server. When symmetric NAT or corporate firewalls block all direct UDP, TURN relays every packet. If the firewall lets no UDP out at all, the client reaches the TURN server over TCP or TLS instead. Cost: full media bandwidth on the TURN server. Typically 10–15% of calls need TURN.
- **ICE** (Interactive Connectivity Establishment): The orchestration layer. Gathers all candidate address pairs, pairs them with the remote, runs a connectivity check for each, and selects the best working pair (highest-priority pair wins). Trickle ICE sends candidates as they are gathered rather than waiting for all of them, which speeds up connection setup.

### 7.4 Simulcast and Bandwidth Adaptation

```mermaid
flowchart LR
    subgraph Sender["Sender (Client A)"]
        CAM["Camera"] --> ENC["Encoder<br/>(VP8 / H.264)"]
        ENC --> L1["Layer 0: 360p<br/>500 Kbps"]
        ENC --> L2["Layer 1: 720p<br/>2.5 Mbps"]
        ENC --> L3["Layer 2: 1080p<br/>5 Mbps"]
    end

    subgraph SFU_sim["SFU — Layer Selector"]
        LS["Bandwidth Estimator<br/>(REMB / TWCC)"]
    end

    subgraph Receivers["Receivers"]
        RX1["Client B<br/>Weak connection → 360p"]
        RX2["Client C<br/>Good connection → 720p"]
        RX3["Client D<br/>Excellent + large screen → 1080p"]
    end

    L1 --> SFU_sim
    L2 --> SFU_sim
    L3 --> SFU_sim
    LS --> RX1
    LS --> RX2
    LS --> RX3

    style CAM fill:#dbeafe,color:#000
    style LS fill:#fef9c3,color:#000
    style RX1 fill:#fee2e2,color:#000
    style RX2 fill:#dcfce7,color:#000
    style RX3 fill:#dbeafe,color:#000
```

*Caption: The sender encodes three quality layers once, and the SFU picks a different layer for each receiver based on its bandwidth estimate, with no re-encoding.*

The sender publishes three RTP streams simultaneously (separate SSRCs/RIDs, one per spatial layer). The SFU uses RTCP feedback — specifically **REMB** (Receiver Estimated Maximum Bitrate) or **Transport-Wide Congestion Control (TWCC)** — to know each subscriber's available bandwidth, then switches which layer it forwards. A layer switch is just forwarding different packets, starting at a keyframe that the SFU usually requests from the sender; no transcoding occurs. The SFU can also pause a layer entirely if a participant's window is minimized or their tile is not visible (SVC/simulcast layer suspension).

### 7.5 Recording Pipeline

```mermaid
flowchart LR
    SFU2["SFU"] -- "RTP tap (per track)" --> RECW["Recording Worker<br/>(Go / ffmpeg)"]
    RECW -- "segments: 10s chunks" --> TMPSTORE["Temp Local Disk<br/>NVMe"]
    TMPSTORE -- "S3 multipart upload" --> S3RAW["S3 Raw Bucket<br/>(opus + vp8 tracks)"]
    S3RAW -- "event trigger" --> TRANSCODE["Transcoding Farm<br/>(AWS MediaConvert / ffmpeg fleet)"]
    TRANSCODE -- "MP4 (H.264 + AAC)" --> S3FINAL["S3 Final Bucket<br/>(MP4)"]
    S3FINAL --> CDN3["CDN<br/>(CloudFront)"]
    CDN3 --> PLAYER["Playback Client"]

    style SFU2 fill:#fef9c3,color:#000
    style RECW fill:#f3e8ff,color:#000
    style TRANSCODE fill:#fee2e2,color:#000
    style S3RAW fill:#dcfce7,color:#000
    style S3FINAL fill:#dcfce7,color:#000
```

*Caption: Raw tracks are uploaded continuously during the call, and the slow transcode to a single MP4 happens afterwards, fully decoupled from the live SFU.*

The recording worker receives raw RTP audio (Opus) and video (VP8/H.264) from the SFU by joining the room as a special internal participant. It writes time-stamped chunks to local NVMe, then uploads them to S3 continuously using multipart upload. When the meeting ends, a transcoding job merges and re-encodes everything into a single H.264/AAC MP4 — which is the format most video players expect. Transcoding is the slow, CPU-intensive step; it typically completes in roughly real-time (1 hour meeting → ~1 hour to transcode at 1× speed, or ~10 minutes on a GPU-accelerated instance).

### 7.6 Latency Budget — Glass-to-Glass < 150 ms

The target of 150 ms end-to-end (camera → display on the other side) breaks down roughly as follows:

| Stage | Budget |
|---|---|
| Camera capture + encoding | 15–30 ms |
| Network (sender → SFU, ~20ms RTT/2) | 10–20 ms |
| SFU processing (forward packet) | < 1 ms |
| Network (SFU → receiver) | 10–20 ms |
| Jitter buffer (absorbs ~1–2 frames) | 30–50 ms |
| Decoding + render | 10–20 ms |
| **Total** | **75–141 ms** |

Key levers: keep the jitter buffer small (requires stable networks), choose media servers close to participants (regional SFU clusters), use hardware encoding/decoding on devices, and prefer Opus for audio (Opus at 20 ms frame size keeps audio latency minimal).

Audio latency matters more perceptually than video latency. Conversations become unnatural above 200 ms one-way delay, so audio processing is always prioritized — lower bitrate, smaller buffers, hardware codec paths.

---

## 8. 📈 Scaling, Bottlenecks & Failure Modes

### Horizontal SFU scaling

A single SFU process (mediasoup) can handle roughly 500–1,000 concurrent streams on a 16-core server, depending on packet rate. You scale by running many SFU processes and assigning rooms to them. Within a very large room (say, 500 attendees in a webinar), you can cascade SFUs: one "ingress" SFU receives all senders, and multiple "egress" SFUs forward to subsets of receivers.

### Signaling server scaling

Signaling servers are stateless HTTP/WebSocket processes. They communicate via Redis Pub/Sub for room events. You can run hundreds of them behind an L7 load balancer. The WebSocket sticky-session requirement is handled at the load balancer level ([consistent hashing](../../Level-02-Data-Layer/08-Consistent-Hashing/README.md) on connection ID).

### Failure modes and mitigations

| Failure | Impact | Mitigation |
|---|---|---|
| SFU process crash | Entire room drops | Process supervision (systemd/k8s), client reconnects within 2–3 s, session state in Redis survives |
| Signaling server crash | WS connection drops | Client auto-reconnects; room state is in Redis, not in-process |
| TURN server overload | 10–15% of calls degrade | TURN clusters behind [DNS](../../Level-00-Foundations/05-DNS/README.md) load balancing; geographic distribution |
| Region outage | All meetings in region drop | DNS failover to another region; active-active multi-region SFU deployment |
| Network congestion | Video quality degrades | Simulcast layer down-switch, bitrate adaptation via REMB/TWCC, audio continues at lower bitrate |
| Recording worker crash | Recording lost | Write chunks to S3 continuously; replay RTP from SFU buffer on restart (limited window) |

### Packet loss resilience

RTP uses sequence numbers. Receivers send RTCP NACK (negative acknowledgement) for missing packets. The SFU or sender retransmits. For audio, FEC (Forward Error Correction) — specifically Opus in-band FEC and RED (video uses ULPFEC/FlexFEC) — adds redundancy so a single lost packet can be reconstructed without a retransmit round trip. Video uses FIR (Full Intra Request) to request a keyframe when loss is severe enough that the decoder can no longer reconstruct frames.

---

## 9. ⚖️ Trade-offs & Alternatives

### SFU vs MCU revisited

You might still choose MCU for very specific cases: a participant on an extremely low-bandwidth mobile connection (2G) who can only receive one 100 Kbps stream benefits from a mixed composite stream. Some systems use a hybrid — SFU for most participants, MCU for low-bandwidth fallback subscribers.

### End-to-end encryption (E2EE)

Standard SFU architecture is not E2EE because DTLS-SRTP terminates at the SFU, which can therefore see the media — yet the SFU only needs RTP headers (routing metadata, not media payloads) to forward packets. WebRTC's **Insertable Streams** API (Chrome/Edge) allows JavaScript to encrypt the media payload in the browser before it hits the WebRTC engine. The SFU can still forward packets (it only sees encrypted payloads), but it cannot record, transcode, or do server-side processing. Jitsi Meet does this in the browser, and Zoom's E2EE mode applies the same idea inside its native clients. In both, cloud recording and other server-side features are disabled.

### Codec choices

| Codec | Pros | Cons |
|---|---|---|
| VP8 | Universal WebRTC support, open | Older, lower efficiency than VP9 |
| VP9 | Better compression than VP8 | Encoding is slower, Safari support was late |
| H.264 | Hardware acceleration everywhere | Patent-encumbered, licensing cost |
| AV1 | Best compression, royalty-free | Encoding is very slow without hardware |
| Opus (audio) | Excellent quality, built into WebRTC | — |

Most production systems use H.264 or VP8 for broadest device compatibility, with AV1 being rolled out for recording/archival where encoding speed is less critical.

### Self-hosted vs cloud WebRTC infrastructure

Running your own SFU (mediasoup, Janus) gives you full control over data locality, costs, and customization. Using a cloud provider (Twilio, Agora, Daily.co) trades control for operational simplicity — they handle TURN, global SFU infrastructure, and SDK maintenance. For a startup, cloud WebRTC is almost always the right first choice. At Zoom's scale, you build your own.

---

## 10. 🌐 How It's Actually Done

**Zoom** runs its own proprietary media servers globally, optimized for their specific codec pipeline. Its native clients use a proprietary UDP-based media transport rather than standard WebRTC, which gives tighter control over congestion control. They encode video on-device with scalable video coding (SVC), so one upstream can be thinned for each receiver without transcoding.

**Google Meet** is built on WebRTC from the ground up (Google helped create the WebRTC standard). They run SFU infrastructure inside Google's global network, giving them extremely low latency because SFUs are placed inside the same PoPs as Google's CDN. Meet uses VP8/VP9 and has recently added AV1 support for screen sharing.

**Microsoft Teams** uses a similar SFU architecture but integrates deeply with Azure's global network. Teams added "Together Mode" using AI-based background segmentation — a good example of ML running client-side on the decoded frames.

**Janus Gateway** and **mediasoup** are the dominant open-source SFU implementations. Janus is written in C and is extremely performant; mediasoup is a C++ native module exposed via Node.js, making it easy to integrate into JavaScript server stacks. Both are production-ready and used at scale by startups and mid-sized companies.

**Twilio Video** is a major commercial SFU-as-a-service. Twilio announced in late 2023 that it would shut the product down, which sent many customers to evaluate Daily, Agora, and LiveKit (an open-source SFU with a hosted offering), and then reversed the decision in 2024. The episode is a useful reminder that a vendor's roadmap is a dependency too.

**Livekit** is worth mentioning — it is a modern open-source SFU written in Go, with excellent Kubernetes-native deployment support, and is rapidly gaining adoption as the successor to the older generation of open-source SFUs.

---

## 11. 📝 Summary

| Decision | Choice | Reason |
|---|---|---|
| Media routing topology | SFU | Best balance of scale and compute cost for group calls |
| Transport protocol | WebRTC (RTP over DTLS-SRTP / UDP) | Open standard, browser-native, encrypted |
| Codec (video) | H.264 / VP8 (hardware) | Universal client support, hardware acceleration |
| Codec (audio) | Opus | Built into WebRTC, excellent at low bitrates |
| NAT traversal | STUN + TURN + ICE | Covers 100% of network topologies |
| Bandwidth adaptation | Simulcast + REMB/TWCC | Layer switching without re-encoding |
| Signaling | WebSocket + Redis Pub/Sub | Low latency, horizontally scalable, stateless servers |
| Recording | RTP tap → ffmpeg → S3 → transcode | Decoupled from real-time path, cost-efficient |
| Metadata storage | PostgreSQL + Redis + Cassandra | Right tool per access pattern |
| Scale | Regional SFU clusters, cascaded for large rooms | Puts compute close to participants |

**Key interview takeaways:**

1. The hardest part of video conferencing is not video — it is NAT traversal and making WebRTC work reliably across every possible network topology.
2. SFU is the right answer for group calls. Know why (no transcoding, simulcast layer switching, one upload per sender).
3. Simulcast is what makes per-subscriber quality adaptation possible without per-subscriber encoding — a critical insight.
4. The signaling plane (WebSocket, SDP relay) and the media plane (RTP, SFU) are completely separate concerns. Design them independently.
5. Latency budget thinking: know where each millisecond goes and which levers you can pull to bring end-to-end latency under 150 ms.
6. Recording is a separate pipeline that taps the SFU — it does not affect the real-time path and should be designed for fault tolerance independently.

---

<!-- nav:start -->

⬅️ **Previous:** [29 · Nearby Friends / Proximity](../29-Nearby-Friends-Proximity/README.md) · 🏠 [All designs](../README.md) · ➡️ **Next:** [31 · E-Commerce Platform (Amazon)](../31-E-Commerce-Platform/README.md)

<!-- nav:end -->
