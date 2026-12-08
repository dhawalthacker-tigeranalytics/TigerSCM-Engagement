# Would You Rather – The Office Edition

> “Because every workplace decision comes with a catch!”

A lightweight, zero-setup, real-time voting game built for a 5–10 minute online Supply Chain Consulting team connect (50–60 participants on desktop and mobile).

No email login, no external database, and no credentials required.

## How to Run a Session

1. **Start hosting:** Click **Host console** in the top-right corner and choose a quick session passcode (4+ characters). *(Optionally preset `HOST_PASSCODE` as an environment variable before deploying.)*
2. **Share the link:** Click **Copy join link** in the Host Console and drop it into Teams, Zoom, or Meet chat.
3. **Participants join instantly:** Everyone enters their name and clicks **Join Game**—they land in the waiting lobby and sync live via Server-Sent Events (SSE).
4. **Run the 5 rounds:** Use the dark-slate Host Console to **Start Game**, **Open Voting**, **Close Voting**, **Reveal Results**, **Hide Results**, **Next Round**, **Reveal / Hide Names** (host-only, hidden by default, never shows individual A/B votes), **End Game**, or **Reset Game**.

## The 5 Rounds

1. **Round 1 – The Meeting Dilemma**
2. **Round 2 – The Client Conundrum**
3. **Round 3 – Work-Life Balance**
4. **Round 4 – The Data Dilemma**
5. **Round 5 – Career Superpower**

## Local Development & Production

```bash
npm install
npm run dev      # Express + Vite middleware on http://localhost:3000
npm run build    # Build production frontend to dist/
npm start        # Run production Express server on port 3000
npm run lint     # TypeScript check
```

## Notes

- All game state, participants, and votes live in server memory (`server.ts`) so there is zero database setup. Restarting the server resets the live session.
- Votes are immutable (one per participant per round) and survive browser refreshes via an `HttpOnly` session cookie (with an in-memory Bearer fallback for iframe previews).
- Aggregate results stay hidden until the host clicks **Reveal Results**. Participant names stay hidden until the host clicks **Reveal Names**, and individual A/B selections are never shared alongside names.
