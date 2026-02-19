# Books & Friends Mobile (Expo)

React Native + Expo implementation of the Books & Friends MVP.

## Features
- Email/password authentication
- Sessions list (public + joined private sessions)
- Create/join/leave session
- Chapter-based progress updates and progress bars
- Flat discussion thread
- Multi-emoji reactions
- Profile page with display name update
- Avatar upload from photo library (resized/compressed before upload)

## Setup
1. Copy env template:

```bash
cp .env.example .env
```

2. Install dependencies:

```bash
npm install
```

3. Start Expo:

```bash
npm run start
```

Then run in iOS simulator, Android emulator, or Expo Go.

## Environment Variables
- `EXPO_PUBLIC_SUPABASE_URL`
- `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

Values are prefilled in `.env.example` with your current Supabase project.

## Backend prerequisites
Use the same Supabase project and schema used by web app:
- `/Users/mgice/web-app/SUPABASE_SCHEMA.sql`

Avatar storage policies must exist for bucket `avatars`.
