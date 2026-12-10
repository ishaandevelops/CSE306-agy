# CSE306 NetLab Arena — Computer Networks Practice & Live Leaderboard

Interactive full-stack study, practice, and live-scoring platform built directly from the **CSE306: Computer Networks** syllabus (`frmCourseSyllabusIPDownload.pdf`) and **Forouzan — Data Communications and Networking with TCP/IP Protocol Suite (6th Ed.)**.

## Features
- **Custom & Seeded Question Set Generator**: Generate randomized or shared-seed (`CN-XXXXXX`) sets across Units I–VI & Practicals with Practice (instant check + hints) or Timed Exam modes.
- **20+ Dynamic Algorithmic Generators**: Infinite randomized numerical & encoding problems for Topology links, Nyquist/Shannon capacity, Propagation/Transmission delay, Hamming (7,4), CRC Modulo-2, Internet Checksum, Pure/Slotted ALOHA, CSMA/CD minimum frame size, Classful & CIDR/VLSM subnetting, IPv4 header & fragmentation, IPv6 zero compression, Dijkstra shortest path, TCP Seq/Ack & Reno Congestion Control, Ports, and Cisco IOS / DOS CLI.
- **Syllabus Mastery Tracker**: Complete CSE306 CO1–CO6, Units I–VI, Practicals checklist, and Forouzan Chapter 1–13 summaries.
- **Textbook Practice Bank & Flashcards**: Searchable bank of **817** Forouzan Practice Set questions/problems and **1,052** interactive glossary flashcards.
- **Cisco IOS & Network CLI Lab Simulator**: Graded lab missions (`ipconfig`, `ping`, `tracert`, `arp -a`, `nslookup`, `RIPv2`, `DHCP`, `IPv6` static routing) plus live CIDR & CRC calculators.
- **Real-Time Live Leaderboard**: Instant updates across all connected users via Server-Sent Events (SSE) and persistent SQLite (`node:sqlite`) storage.

## Run Locally
Requires **Node.js >= 22.5** (tested on Node v26.13.1, zero npm dependencies).

```bash
npm start
# Open http://localhost:3000
```

Run automated tests:
```bash
npm test
```

## Public Deployment (Render / Railway / Docker)
Because the live leaderboard uses persistent SQLite (`node:sqlite`) and real-time Server-Sent Events (SSE), **Render** or **Railway** (long-running Node/Docker container) is recommended.

### Option 1: Render (Free Web Service)
1. Push this repository to GitHub.
2. In Render, click **New + -> Blueprint** (or **Web Service**) and connect the repo.
3. Render automatically reads `render.yaml` (`node server.js` on Node 24).

### Option 2: Railway
1. Push to GitHub or run `npx @railway/cli up` after logging in (`railway login`).
2. Railway uses `railway.json` and `Dockerfile`.

### Option 3: Docker
```bash
docker build -t cse306-netlab .
docker run -p 3000:3000 -v cse306_data:/app/storage cse306-netlab
```
