# NUB STRANGERS

A responsive anonymous random **text chat** starter platform built with Node.js, Express, Socket.IO and SQLite.

## Requirements
- Node.js 20+
- npm

## Run locally

```bash
cp .env.example .env
npm install
npm start
```

Open http://localhost:3000 in two separate browser sessions to test matching and messaging.

## Included
- Anonymous random one-to-one matching
- Real-time text messages (max 1,000 characters)
- Next stranger / end chat
- Short-term repeat-match avoidance
- Report flow and SQLite report records
- In-memory block for the reported pair during the running server process
- Message rate limiting, HTTP rate limiting, Helmet headers and payload limits
- Responsive mobile-first interface
- 18+ self-attestation gate

## Important production notes
This is a working MVP foundation, not a fully moderated production service. Before opening it to the public:
1. Deploy behind HTTPS/WSS and set a long random `SESSION_SECRET`.
2. Add robust age assurance appropriate to your jurisdiction; the current 18+ screen is self-attestation only.
3. Implement persistent user-level blocking, moderator review tooling, report-retention/deletion policy, and an abuse-response process. The current report block is in-memory and resets on restart.
4. Add CAPTCHA or equivalent bot protection, distributed rate limits, monitoring, backups and resource limits.
5. For multiple server instances, move matchmaking state to Redis and use the Socket.IO Redis adapter; the current queue is single-process memory.
6. Configure a privacy notice and terms before collecting or processing real user traffic. Chat messages are relayed live and are not written to the database.

## Environment
- `PORT`: HTTP port (default 3000)
- `SESSION_SECRET`: HMAC secret used to pseudonymize report identities; set a strong random value
- `DATABASE_PATH`: SQLite database path (default `./data/nub-strangers.sqlite`)
