# Books & Friends - Project Specification (V1)

## 1. Overview
Books & Friends is a social reading app where users can register, create or join reading sessions for a single book, post chapter-based progress, discuss in one flat thread, and react to comments with multiple emojis.

## 2. Platforms and Services
- Product platforms:
  - Web App
  - Mobile App
- Backend services:
  - Supabase Auth
  - Supabase Postgres
  - Supabase Realtime
  - Supabase Storage (for profile avatars)

## 3. User Model
- Anyone can register.
- Registered users are members.
- No special host permissions in V1 (host does not get extra moderation/admin controls beyond normal membership behavior).

## 4. Core Domain Rules (V1)
- Each reading session contains exactly one book.
- Session visibility is set by the session creator (host):
  - Public: visible and joinable by any member.
  - Private: only directly accessible via explicit invitation mechanism implemented in app flow (simple private membership gate).
- Progress is tracked by chapter count only (not pages).
- Discussion is a single flat thread per session (no nested replies).
- Members can add multiple emoji reactions to comments.
- No notifications in V1.
- No search feature in V1.

## 5. Functional Requirements
### 5.1 Authentication and Profile
- FR-1: User can sign up and log in via Supabase Auth.
- FR-2: Member can create and update a basic profile (display name, avatar).

### 5.2 Session Management
- FR-3: Member can create a reading session with:
  - Book title (required)
  - Book author (required)
  - Total chapters or chapter range (required, chapter-based)
  - Visibility: public or private (required)
- FR-4: Member can view a list of available sessions (without search).
- FR-5: Member can join or leave a session.

### 5.3 Progress Tracking
- FR-6: Member can submit and update chapter progress for joined sessions.
- FR-7: Session UI displays progress as a progress bar based on chapters completed vs total chapters.
- FR-8: Progress view shows each member's chapter progress.

### 5.4 Discussion and Reactions
- FR-9: Each session has one flat discussion thread.
- FR-10: Member can post, edit, and delete their own comments.
- FR-11: Member can react to comments with emoji.
- FR-12: Member can add multiple different emoji reactions to the same comment.

## 6. Out of Scope (V1)
- Notifications (in-app, email, push)
- Search/filter for books or sessions
- Nested/threaded comment replies
- Page-based progress tracking
- Host/admin moderation permissions

## 7. Data Model (Supabase/Postgres)
### 7.1 Tables
- `profiles`
  - `id` (uuid, pk, references auth.users.id)
  - `display_name` (text, required)
  - `avatar_url` (text, nullable)
  - `created_at`, `updated_at`

- `sessions`
  - `id` (uuid, pk)
  - `created_by` (uuid, fk -> profiles.id)
  - `book_title` (text, required)
  - `book_author` (text, required)
  - `total_chapters` (int, required, > 0)
  - `visibility` (enum: `public`, `private`)
  - `created_at`, `updated_at`

- `session_members`
  - `id` (uuid, pk)
  - `session_id` (uuid, fk -> sessions.id)
  - `member_id` (uuid, fk -> profiles.id)
  - `joined_at`
  - Unique constraint: (`session_id`, `member_id`)

- `progress_updates`
  - `id` (uuid, pk)
  - `session_id` (uuid, fk -> sessions.id)
  - `member_id` (uuid, fk -> profiles.id)
  - `chapters_completed` (int, required, >= 0)
  - `updated_at`
  - Unique constraint: (`session_id`, `member_id`) for current progress snapshot

- `comments`
  - `id` (uuid, pk)
  - `session_id` (uuid, fk -> sessions.id)
  - `member_id` (uuid, fk -> profiles.id)
  - `body` (text, required)
  - `created_at`, `updated_at`

- `comment_reactions`
  - `id` (uuid, pk)
  - `comment_id` (uuid, fk -> comments.id)
  - `member_id` (uuid, fk -> profiles.id)
  - `emoji` (text, required)
  - `created_at`
  - Unique constraint: (`comment_id`, `member_id`, `emoji`) to allow multiple emojis but prevent duplicate same-emoji spam by same member

### 7.2 Suggested Validation Constraints
- `progress_updates.chapters_completed <= sessions.total_chapters`
- `comments.body` non-empty and length-limited
- `sessions.book_title` and `sessions.book_author` non-empty

## 8. Authorization and Security (RLS)
- Require auth for all member actions.
- Members can read sessions they are allowed to access:
  - Public sessions: all authenticated members
  - Private sessions: members of that session only
- Members can create sessions.
- Members can join eligible sessions and view joined session content.
- Members can insert/update only their own progress rows.
- Members can insert/update/delete only their own comments.
- Members can insert/delete only their own reactions.
- No elevated host-only controls in V1.

## 9. Realtime Behavior
- Realtime updates enabled for:
  - New/edited comments in a session
  - New/updated progress in a session
  - New/deleted reactions in a session
- Client subscribes only to joined/opened sessions to limit load.

## 10. UX Requirements
### 10.1 Web and Mobile Shared UX
- Auth screens: sign up, login
- Session list screen (no search)
- Create session form
- Session detail screen:
  - Book metadata (title, author, total chapters)
  - Members list
  - Progress bars by member (chapter-based)
  - Flat discussion thread
  - Emoji reaction controls on each comment

### 10.2 Progress Bar Definition
- Progress percent = `chapters_completed / total_chapters * 100`
- Clamp UI value between 0% and 100%
- Display text: `"X / Y chapters"`

## 11. API and Backend Boundaries
- Supabase handles auth/session tokens.
- Postgres handles relational data and constraints.
- Realtime used for session activity feeds.
- No notifications subsystem in V1.
- No external book metadata API in V1 (manual title/author entry).

## 12. Non-Functional Requirements
- Responsive UI for desktop and mobile web.
- Basic accessibility baseline (semantic forms, keyboard access, contrast-compliant text).
- Audit fields (`created_at`, `updated_at`) on core entities.
- Pagination on comments for scalability (recommended default page size: 20-50).

## 13. Acceptance Criteria (V1)
- AC-1: New user can register/login and create profile.
- AC-2: Member can create a session with one book and required fields.
- AC-3: Session visibility can be set to public or private.
- AC-4: Member can join a session they are permitted to access.
- AC-5: Member can submit/update chapter progress and see progress bar updates.
- AC-6: Members can post in one flat discussion thread.
- AC-7: Members can react to comments with multiple emoji types.
- AC-8: No notification feature is present.
- AC-9: No search feature is present.
- AC-10: RLS enforces ownership and private session access rules.

## 14. Delivery Scope Recommendation
### Phase 1 (MVP)
- Auth/profile
- Session create/list/join/leave
- Chapter progress with progress bars
- Flat comments and emoji reactions
- RLS policies and basic realtime

### Phase 2 (Later)
- Notifications
- Search/discovery improvements
- Host moderation controls
- Richer invites and book metadata integrations

## 15. Current Supabase Setup (As Implemented)
### 15.1 Project Config
- Supabase URL: `https://hgjspghidcxjbfiskxrx.supabase.co`
- Supabase publishable API key (client-side): `sb_publishable_csKPOVxnMDD_d5eoq7d6Pg_MiDMiqAp`
- Frontend env vars:
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_PUBLISHABLE_KEY`
- Reference env template: `/Users/mgice/web-app/.env.example`

### 15.2 Database and Policies
- Schema and RLS source of truth: `/Users/mgice/web-app/SUPABASE_SCHEMA.sql`
- RLS design notes:
  - Session creator is assigned server-side using trigger `set_session_creator()`.
  - Session member identity is assigned server-side using trigger `set_session_member_id()`.
  - Membership checks use security-definer function `is_session_member(uuid)` to avoid recursive RLS policy evaluation.
  - Sessions visibility policy allows:
    - all public sessions
    - session creator access
    - session members

### 15.3 Client Integration Details
- Current web app uses Supabase Auth and PostgREST over direct HTTP helper functions (not `@supabase/supabase-js` SDK) in:
  - `/Users/mgice/web-app/src/lib/supabase.ts`
- Session/auth state is stored in browser local storage key:
  - `books_friends_session`
