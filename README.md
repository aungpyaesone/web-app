# Books & Friends (Web App)

Web-first implementation of Books & Friends using React + Vite and Supabase REST/Auth APIs.

## Features Implemented
- Email/password sign up and sign in
- Session list (public + joined private sessions)
- Create session (single book, chapter count, public/private)
- Join/leave public sessions
- Chapter-based progress updates with progress bars
- Flat discussion thread per session
- Multi-emoji reactions per comment
- Responsive UI for desktop/tablet/mobile

## Prerequisites
- Node.js 20+
- A Supabase project

## 1. Configure Environment
Create `.env.local` in the project root:

```bash
VITE_SUPABASE_URL=https://hgjspghidcxjbfiskxrx.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_csKPOVxnMDD_d5eoq7d6Pg_MiDMiqAp
```

You can copy from `.env.example`.

## 2. Create Database Schema
In Supabase SQL Editor, run:

- `/Users/mgice/web-app/SUPABASE_SCHEMA.sql`

This creates all required tables and row-level security policies.

## 3. Install and Run
```bash
npm install
npm run dev
```

Then open the local Vite URL (usually `http://localhost:5173`).

## Notes
- Private sessions are visible only to members.
- In V1, there are no notifications and no search.
- No host-only moderation/admin controls are included.
