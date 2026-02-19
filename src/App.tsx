import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import './App.css'
import {
  getPublicObjectUrl,
  getStoredSession,
  getUser,
  hasSupabaseConfig,
  restDelete,
  restInsert,
  restPatch,
  restSelect,
  signIn,
  signUp,
  storeSession,
  uploadStorageObject,
} from './lib/supabase'
import type { AuthSession } from './lib/supabase'

type Profile = {
  id: string
  display_name: string
  avatar_url: string | null
}

type SessionRow = {
  id: string
  created_by: string
  book_title: string
  book_author: string
  total_chapters: number
  visibility: 'public' | 'private'
  created_at: string
}

type SessionMemberRow = {
  session_id: string
  member_id: string
}

type SessionMemberWithProfile = {
  member_id: string
  profiles: {
    display_name: string
    avatar_url: string | null
  } | null
}

type ProgressRow = {
  member_id: string
  chapters_completed: number
  profiles: {
    display_name: string
    avatar_url: string | null
  } | null
}

type CommentRow = {
  id: string
  member_id: string
  body: string
  created_at: string
  profiles: {
    display_name: string
    avatar_url: string | null
  } | null
}

type ReactionRow = {
  comment_id: string
  member_id: string
  emoji: string
}

type SessionDetails = {
  members: SessionMemberWithProfile[]
  progress: ProgressRow[]
  comments: CommentRow[]
  reactions: ReactionRow[]
}

const REACTIONS = ['👍', '❤️', '🔥', '👏', '📚']
const AVATAR_BUCKET = 'avatars'
const AVATAR_MAX_INPUT_BYTES = 8 * 1024 * 1024
const AVATAR_MAX_DIMENSION = 512

const formatDate = (iso: string): string =>
  new Date(iso).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })

const initialsFor = (name: string): string =>
  name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'R'

async function processAvatarImage(
  file: File,
): Promise<{ blob: Blob; extension: 'webp' | 'jpg'; mime: 'image/webp' | 'image/jpeg' }> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file.')
  }
  if (file.size > AVATAR_MAX_INPUT_BYTES) {
    throw new Error('Image too large. Please choose a file under 8MB.')
  }

  const srcUrl = URL.createObjectURL(file)
  const img = new Image()
  img.src = srcUrl
  await img.decode()

  const maxSide = Math.max(img.naturalWidth, img.naturalHeight)
  const scale = maxSide > AVATAR_MAX_DIMENSION ? AVATAR_MAX_DIMENSION / maxSide : 1
  const targetWidth = Math.max(1, Math.round(img.naturalWidth * scale))
  const targetHeight = Math.max(1, Math.round(img.naturalHeight * scale))

  const canvas = document.createElement('canvas')
  canvas.width = targetWidth
  canvas.height = targetHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    URL.revokeObjectURL(srcUrl)
    throw new Error('Could not process image.')
  }
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight)
  URL.revokeObjectURL(srcUrl)

  const webpBlob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/webp', 0.86),
  )
  if (webpBlob) {
    return { blob: webpBlob, extension: 'webp', mime: 'image/webp' }
  }

  const jpgBlob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.86),
  )
  if (!jpgBlob) {
    throw new Error('Could not process image.')
  }
  return { blob: jpgBlob, extension: 'jpg', mime: 'image/jpeg' }
}

function App() {
  const [authSession, setAuthSession] = useState<AuthSession | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [authBusy, setAuthBusy] = useState(false)
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin')
  const [authError, setAuthError] = useState('')

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileNameInput, setProfileNameInput] = useState('')
  const [avatarUploadBusy, setAvatarUploadBusy] = useState(false)

  const [sessions, setSessions] = useState<SessionRow[]>([])
  const [joinedSessionIds, setJoinedSessionIds] = useState<Set<string>>(new Set())
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null)
  const [details, setDetails] = useState<SessionDetails | null>(null)
  const [dataError, setDataError] = useState('')
  const [isLoadingData, setIsLoadingData] = useState(false)

  const [title, setTitle] = useState('')
  const [author, setAuthor] = useState('')
  const [chapters, setChapters] = useState(12)
  const [visibility, setVisibility] = useState<'public' | 'private'>('public')

  const [progressInput, setProgressInput] = useState(0)
  const [commentInput, setCommentInput] = useState('')
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null)
  const [editingCommentInput, setEditingCommentInput] = useState('')
  const [currentPage, setCurrentPage] = useState<'sessions' | 'profile'>('sessions')

  useEffect(() => {
    const restore = async () => {
      const saved = getStoredSession()
      if (!saved?.access_token) {
        setAuthLoading(false)
        return
      }

      try {
        const user = await getUser(saved.access_token)
        const restored: AuthSession = {
          ...saved,
          user,
        }
        setAuthSession(restored)
        storeSession(restored)
      } catch {
        storeSession(null)
      } finally {
        setAuthLoading(false)
      }
    }

    void restore()
  }, [])

  useEffect(() => {
    if (!authSession?.access_token) {
      setProfile(null)
      setProfileNameInput('')
      setSessions([])
      setJoinedSessionIds(new Set())
      setSelectedSessionId(null)
      setDetails(null)
      return
    }

    const bootstrap = async () => {
      setIsLoadingData(true)
      setDataError('')
      try {
        await ensureProfile(authSession)
        await loadSessions(authSession)
      } catch (error) {
        setDataError(error instanceof Error ? error.message : 'Failed to load data.')
      } finally {
        setIsLoadingData(false)
      }
    }

    void bootstrap()
  }, [authSession])

  useEffect(() => {
    if (!authSession?.access_token || !selectedSessionId) {
      setDetails(null)
      return
    }

    const loadDetail = async () => {
      try {
        const detail = await fetchSessionDetails(authSession.access_token, selectedSessionId)
        setDetails(detail)
      } catch (error) {
        setDataError(error instanceof Error ? error.message : 'Failed to load session details.')
      }
    }

    void loadDetail()
  }, [authSession?.access_token, selectedSessionId])

  useEffect(() => {
    if (!authSession?.access_token || !selectedSessionId || !joinedSessionIds.has(selectedSessionId)) {
      return
    }

    const intervalId = window.setInterval(() => {
      void fetchSessionDetails(authSession.access_token, selectedSessionId)
        .then((result) => setDetails(result))
        .catch(() => undefined)
    }, 6000)

    return () => window.clearInterval(intervalId)
  }, [authSession?.access_token, selectedSessionId, joinedSessionIds])

  useEffect(() => {
    if (!authSession) return

    const intervalId = window.setInterval(() => {
      void loadSessions(authSession).catch(() => undefined)
    }, 12000)

    return () => window.clearInterval(intervalId)
  }, [authSession])

  const selectedSession = useMemo(
    () => sessions.find((item) => item.id === selectedSessionId) ?? null,
    [sessions, selectedSessionId],
  )
  const createdSessionsCount = useMemo(
    () => sessions.filter((item) => item.created_by === authSession?.user.id).length,
    [sessions, authSession?.user.id],
  )

  useEffect(() => {
    if (!authSession || !selectedSession || !details) return

    const mine = details.progress.find((row) => row.member_id === authSession.user.id)
    setProgressInput(mine?.chapters_completed ?? 0)
  }, [authSession, selectedSession, details])

  async function ensureProfile(session: AuthSession): Promise<void> {
    const token = session.access_token
    const userId = session.user.id
    const existing = await restSelect<Profile>(
      'profiles',
      token,
      `select=id,display_name,avatar_url&id=eq.${userId}`,
    )

    if (existing.length > 0) {
      setProfile(existing[0])
      setProfileNameInput(existing[0].display_name)
      return
    }

    const fallback = session.user.email?.split('@')[0] || 'Reader'
    const created = await restInsert<Profile>('profiles', token, { id: userId, display_name: fallback })
    const value = created[0] ?? { id: userId, display_name: fallback, avatar_url: null }
    setProfile(value)
    setProfileNameInput(value.display_name)
  }

  async function loadSessions(session: AuthSession): Promise<void> {
    const token = session.access_token
    const userId = session.user.id

    const [publicSessions, memberships] = await Promise.all([
      restSelect<SessionRow>(
        'sessions',
        token,
        'select=id,created_by,book_title,book_author,total_chapters,visibility,created_at&visibility=eq.public&order=created_at.desc',
      ),
      restSelect<SessionMemberRow>(
        'session_members',
        token,
        `select=session_id,member_id&member_id=eq.${userId}`,
      ),
    ])

    const joinedIds = memberships.map((item) => item.session_id)
    let joinedSessions: SessionRow[] = []

    if (joinedIds.length > 0) {
      const inList = joinedIds.join(',')
      joinedSessions = await restSelect<SessionRow>(
        'sessions',
        token,
        `select=id,created_by,book_title,book_author,total_chapters,visibility,created_at&id=in.(${inList})`,
      )
    }

    const merged = new Map<string, SessionRow>()
    for (const item of publicSessions) merged.set(item.id, item)
    for (const item of joinedSessions) merged.set(item.id, item)

    const ordered = [...merged.values()].sort(
      (a, b) => +new Date(b.created_at) - +new Date(a.created_at),
    )

    setSessions(ordered)
    setJoinedSessionIds(new Set(joinedIds))
    setSelectedSessionId((prev) => {
      if (prev && ordered.some((item) => item.id === prev)) return prev
      return ordered[0]?.id ?? null
    })
  }

  async function fetchSessionDetails(token: string, sessionId: string): Promise<SessionDetails> {
    const [members, progress, comments] = await Promise.all([
      restSelect<SessionMemberWithProfile>(
        'session_members',
        token,
        `select=member_id,profiles(display_name,avatar_url)&session_id=eq.${sessionId}`,
      ),
      restSelect<ProgressRow>(
        'progress_updates',
        token,
        `select=member_id,chapters_completed,profiles(display_name,avatar_url)&session_id=eq.${sessionId}`,
      ),
      restSelect<CommentRow>(
        'comments',
        token,
        `select=id,member_id,body,created_at,profiles(display_name,avatar_url)&session_id=eq.${sessionId}&order=created_at.asc`,
      ),
    ])

    let reactions: ReactionRow[] = []
    if (comments.length > 0) {
      const commentIds = comments.map((item) => item.id).join(',')
      reactions = await restSelect<ReactionRow>(
        'comment_reactions',
        token,
        `select=comment_id,member_id,emoji&comment_id=in.(${commentIds})`,
      )
    }

    return {
      members,
      progress,
      comments,
      reactions,
    }
  }

  const onAuthSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!email || !password) return

    setAuthBusy(true)
    setAuthError('')

    try {
      if (authMode === 'signup') {
        await signUp(email.trim(), password)
      }

      const signed = await signIn(email.trim(), password)
      setAuthSession(signed)
      storeSession(signed)
      setEmail('')
      setPassword('')
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Authentication failed.')
    } finally {
      setAuthBusy(false)
    }
  }

  const onSaveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!authSession?.access_token) return

    const value = profileNameInput.trim()
    if (!value) return

    try {
      const updated = await restPatch<Profile>(
        'profiles',
        authSession.access_token,
        `id=eq.${authSession.user.id}`,
        { display_name: value },
      )
      if (updated[0]) {
        setProfile(updated[0])
      }
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Could not update profile.')
    }
  }

  const onAvatarUpload = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!authSession?.access_token) return

    const form = event.currentTarget
    const input = form.elements.namedItem('avatar') as HTMLInputElement | null
    const file = input?.files?.[0]
    if (!file) return

    setAvatarUploadBusy(true)
    setDataError('')

    try {
      const processed = await processAvatarImage(file)
      const uploadFile = new File([processed.blob], `avatar.${processed.extension}`, {
        type: processed.mime,
      })
      const path = `${authSession.user.id}/avatar.${processed.extension}`

      await uploadStorageObject(AVATAR_BUCKET, path, uploadFile, authSession.access_token)
      const avatarUrl = `${getPublicObjectUrl(AVATAR_BUCKET, path)}?t=${Date.now()}`
      const updated = await restPatch<Profile>(
        'profiles',
        authSession.access_token,
        `id=eq.${authSession.user.id}`,
        { avatar_url: avatarUrl },
      )
      if (updated[0]) setProfile(updated[0])
      form.reset()
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Could not upload avatar.')
    } finally {
      setAvatarUploadBusy(false)
    }
  }

  const onCreateSession = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!authSession?.access_token) return

    const cleanTitle = title.trim()
    const cleanAuthor = author.trim()
    if (!cleanTitle || !cleanAuthor || chapters <= 0) return

    setDataError('')

    try {
      const created = await restInsert<SessionRow>('sessions', authSession.access_token, {
        book_title: cleanTitle,
        book_author: cleanAuthor,
        total_chapters: chapters,
        visibility,
      })

      const newSession = created[0]
      if (!newSession) throw new Error('Session creation failed.')

      await restInsert<SessionMemberRow>('session_members', authSession.access_token, {
        session_id: newSession.id,
      })

      setTitle('')
      setAuthor('')
      setChapters(12)
      setVisibility('public')
      await loadSessions(authSession)
      setSelectedSessionId(newSession.id)
      const detail = await fetchSessionDetails(authSession.access_token, newSession.id)
      setDetails(detail)
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Could not create session.')
    }
  }

  const onJoin = async (sessionId: string) => {
    if (!authSession?.access_token) return

    try {
      await restInsert<SessionMemberRow>(
        'session_members',
        authSession.access_token,
        {
          session_id: sessionId,
        },
        'on_conflict=session_id,member_id',
        'resolution=merge-duplicates',
      )
      await loadSessions(authSession)
      if (selectedSessionId === sessionId) {
        const detail = await fetchSessionDetails(authSession.access_token, sessionId)
        setDetails(detail)
      }
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Could not join session.')
    }
  }

  const onLeave = async (sessionId: string) => {
    if (!authSession?.access_token) return

    try {
      await restDelete('session_members', authSession.access_token, `session_id=eq.${sessionId}`)
      await loadSessions(authSession)
      if (selectedSessionId === sessionId) {
        setSelectedSessionId(null)
        setDetails(null)
      }
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Could not leave session.')
    }
  }

  const onSaveProgress = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!authSession?.access_token || !selectedSession) return

    const safeProgress = Math.max(0, Math.min(progressInput, selectedSession.total_chapters))

    try {
      await restInsert<ProgressRow>(
        'progress_updates',
        authSession.access_token,
        {
          session_id: selectedSession.id,
          member_id: authSession.user.id,
          chapters_completed: safeProgress,
        },
        'on_conflict=session_id,member_id',
        'resolution=merge-duplicates',
      )

      const detail = await fetchSessionDetails(authSession.access_token, selectedSession.id)
      setDetails(detail)
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Could not update progress.')
    }
  }

  const onPostComment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!authSession?.access_token || !selectedSession) return

    const body = commentInput.trim()
    if (!body) return

    try {
      await restInsert<CommentRow>('comments', authSession.access_token, {
        session_id: selectedSession.id,
        member_id: authSession.user.id,
        body,
      })
      setCommentInput('')
      const detail = await fetchSessionDetails(authSession.access_token, selectedSession.id)
      setDetails(detail)
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Could not post comment.')
    }
  }

  const onSaveCommentEdit = async (commentId: string) => {
    if (!authSession?.access_token || !selectedSession) return

    const body = editingCommentInput.trim()
    if (!body) return

    try {
      await restPatch<CommentRow>(
        'comments',
        authSession.access_token,
        `id=eq.${commentId}&member_id=eq.${authSession.user.id}`,
        { body },
      )
      setEditingCommentId(null)
      setEditingCommentInput('')
      const detail = await fetchSessionDetails(authSession.access_token, selectedSession.id)
      setDetails(detail)
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Could not update comment.')
    }
  }

  const onDeleteComment = async (commentId: string) => {
    if (!authSession?.access_token || !selectedSession) return

    try {
      await restDelete(
        'comments',
        authSession.access_token,
        `id=eq.${commentId}&member_id=eq.${authSession.user.id}`,
      )
      if (editingCommentId === commentId) {
        setEditingCommentId(null)
        setEditingCommentInput('')
      }
      const detail = await fetchSessionDetails(authSession.access_token, selectedSession.id)
      setDetails(detail)
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Could not delete comment.')
    }
  }

  const onToggleReaction = async (commentId: string, emoji: string) => {
    if (!authSession?.access_token || !selectedSession || !details) return

    const existing = details.reactions.some(
      (reaction) =>
        reaction.comment_id === commentId &&
        reaction.member_id === authSession.user.id &&
        reaction.emoji === emoji,
    )

    try {
      if (existing) {
        await restDelete(
          'comment_reactions',
          authSession.access_token,
          `comment_id=eq.${commentId}&member_id=eq.${authSession.user.id}&emoji=eq.${encodeURIComponent(
            emoji,
          )}`,
        )
      } else {
        await restInsert<ReactionRow>('comment_reactions', authSession.access_token, {
          comment_id: commentId,
          member_id: authSession.user.id,
          emoji,
        })
      }

      const detail = await fetchSessionDetails(authSession.access_token, selectedSession.id)
      setDetails(detail)
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Could not update reaction.')
    }
  }

  const signOut = () => {
    storeSession(null)
    setAuthSession(null)
    setAuthError('')
    setDataError('')
    setEmail('')
    setPassword('')
    setCurrentPage('sessions')
  }

  if (!hasSupabaseConfig) {
    return (
      <div className="center-wrap">
        <div className="panel warning">
          <h1>Books & Friends</h1>
          <p>
            Missing Supabase config. Add <code>VITE_SUPABASE_URL</code> and{' '}
            <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> to your <code>.env.local</code> file.
          </p>
        </div>
      </div>
    )
  }

  if (authLoading) {
    return (
      <div className="center-wrap">
        <div className="panel">Loading...</div>
      </div>
    )
  }

  if (!authSession) {
    return (
      <div className="center-wrap">
        <section className="panel auth-panel">
          <h1>Books & Friends</h1>
          <p className="muted">Read together. Track chapters. Talk about books.</p>

          <div className="auth-toggle" role="tablist" aria-label="Auth mode">
            <button
              className={authMode === 'signin' ? 'active' : ''}
              onClick={() => setAuthMode('signin')}
              type="button"
            >
              Sign In
            </button>
            <button
              className={authMode === 'signup' ? 'active' : ''}
              onClick={() => setAuthMode('signup')}
              type="button"
            >
              Create Account
            </button>
          </div>

          <form className="stack" onSubmit={onAuthSubmit}>
            <label>
              Email
              <input
                autoComplete="email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </label>

            <label>
              Password
              <input
                autoComplete="current-password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={6}
                required
              />
            </label>

            <button className="primary" disabled={authBusy} type="submit">
              {authBusy ? 'Working...' : authMode === 'signin' ? 'Sign In' : 'Sign Up'}
            </button>
          </form>

          {authError ? <p className="error-text">{authError}</p> : null}
        </section>
      </div>
    )
  }

  return (
    <div className="app-shell">
      <header className="app-header panel">
        <div className="identity">
          {profile?.avatar_url ? (
            <img className="avatar lg" src={profile.avatar_url} alt={`${profile.display_name} avatar`} />
          ) : (
            <div className="avatar-fallback lg">{initialsFor(profile?.display_name || 'Reader')}</div>
          )}
          <h1>Books & Friends</h1>
          <p className="muted">Welcome {profile?.display_name || authSession.user.email || 'Reader'}</p>
        </div>
        <div className="header-actions">
          <nav className="page-nav" aria-label="Main pages">
            <button
              className={currentPage === 'sessions' ? 'active' : ''}
              onClick={() => setCurrentPage('sessions')}
              type="button"
            >
              Sessions
            </button>
            <button
              className={currentPage === 'profile' ? 'active' : ''}
              onClick={() => setCurrentPage('profile')}
              type="button"
            >
              Profile
            </button>
          </nav>
          <button onClick={signOut} type="button">
            Sign Out
          </button>
        </div>
      </header>

      {dataError ? <div className="panel error-strip">{dataError}</div> : null}

      {currentPage === 'profile' ? (
        <main className="profile-page">
          <section className="panel profile-hero">
            {profile?.avatar_url ? (
              <img className="avatar xl" src={profile.avatar_url} alt={`${profile.display_name} avatar`} />
            ) : (
              <div className="avatar-fallback xl">{initialsFor(profile?.display_name || 'Reader')}</div>
            )}
            <div>
              <h2>{profile?.display_name || 'Reader'}</h2>
              <p className="muted">{authSession.user.email}</p>
            </div>
          </section>

          <section className="profile-stats">
            <article className="panel stat-card">
              <span className="muted">Joined Sessions</span>
              <strong>{joinedSessionIds.size}</strong>
            </article>
            <article className="panel stat-card">
              <span className="muted">Created Sessions</span>
              <strong>{createdSessionsCount}</strong>
            </article>
          </section>

          <section className="panel profile-edit">
            <h3>Profile Settings</h3>
            <form className="stack profile-form" onSubmit={onSaveProfile}>
              <label>
                Display name
                <input
                  value={profileNameInput}
                  onChange={(event) => setProfileNameInput(event.target.value)}
                  maxLength={40}
                  required
                />
              </label>
              <button type="submit">Update Profile</button>
            </form>

            <form className="stack profile-form" onSubmit={onAvatarUpload}>
              <label>
                Profile avatar
                <input accept="image/*" name="avatar" type="file" />
              </label>
              <p className="muted">Images are resized to 512px max and compressed before upload.</p>
              <button type="submit" disabled={avatarUploadBusy}>
                {avatarUploadBusy ? 'Uploading...' : 'Upload Avatar'}
              </button>
            </form>
          </section>
        </main>
      ) : (
        <main className="layout">
          <section className="panel sessions-panel">
            <div className="section-head">
              <h2>Reading Sessions</h2>
              {isLoadingData ? <span className="muted">Refreshing...</span> : null}
            </div>

            <ul className="session-list">
              {sessions.map((item) => {
                const joined = joinedSessionIds.has(item.id)
                return (
                  <li key={item.id}>
                    <button
                      className={`session-item ${selectedSessionId === item.id ? 'selected' : ''}`}
                      onClick={() => setSelectedSessionId(item.id)}
                      type="button"
                    >
                      <div className="line">
                        <strong>{item.book_title}</strong>
                        <span className={`pill ${item.visibility}`}>{item.visibility}</span>
                      </div>
                      <div className="line muted">{item.book_author}</div>
                      <div className="line muted">{item.total_chapters} chapters</div>
                      <div className="line actions">
                        {joined ? (
                          <button
                            className="ghost"
                            onClick={(event) => {
                              event.stopPropagation()
                              void onLeave(item.id)
                            }}
                            type="button"
                          >
                            Leave
                          </button>
                        ) : (
                          <button
                            className="primary"
                            onClick={(event) => {
                              event.stopPropagation()
                              void onJoin(item.id)
                            }}
                            type="button"
                          >
                            Join
                          </button>
                        )}
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>

            <h3>Create Session</h3>
            <form className="stack" onSubmit={onCreateSession}>
              <label>
                Book title
                <input value={title} onChange={(event) => setTitle(event.target.value)} required />
              </label>
              <label>
                Author
                <input value={author} onChange={(event) => setAuthor(event.target.value)} required />
              </label>
              <label>
                Total chapters
                <input
                  min={1}
                  type="number"
                  value={chapters}
                  onChange={(event) => setChapters(Number(event.target.value) || 1)}
                  required
                />
              </label>
              <label>
                Visibility
                <select
                  value={visibility}
                  onChange={(event) => setVisibility(event.target.value as 'public' | 'private')}
                >
                  <option value="public">Public</option>
                  <option value="private">Private</option>
                </select>
              </label>
              <button className="primary" type="submit">
                Create Session
              </button>
            </form>
          </section>

          <section className="panel detail-panel">
            {!selectedSession ? (
              <div className="empty-state">Select a session to view progress and discussion.</div>
            ) : !joinedSessionIds.has(selectedSession.id) ? (
              <div className="empty-state">Join this session to view members, progress, and discussion.</div>
            ) : (
              <>
                <div className="section-head">
                  <div>
                    <h2>{selectedSession.book_title}</h2>
                    <p className="muted">
                      {selectedSession.book_author} • {selectedSession.total_chapters} chapters
                    </p>
                  </div>
                </div>

                <div className="grid-2">
                  <article className="sub-panel">
                    <h3>Your Progress</h3>
                    <form className="inline-form" onSubmit={onSaveProgress}>
                      <input
                        min={0}
                        max={selectedSession.total_chapters}
                        type="number"
                        value={progressInput}
                        onChange={(event) => setProgressInput(Number(event.target.value) || 0)}
                      />
                      <button className="primary" type="submit">
                        Save
                      </button>
                    </form>
                    <p className="muted">
                      Set chapters completed out of {selectedSession.total_chapters}.
                    </p>
                  </article>

                  <article className="sub-panel">
                    <h3>Members Progress</h3>
                    <ul className="progress-list">
                      {(details?.members ?? []).map((member) => {
                        const progressValue =
                          details?.progress.find((row) => row.member_id === member.member_id)
                            ?.chapters_completed ?? 0
                        const percent = Math.min(
                          100,
                          Math.round((progressValue / selectedSession.total_chapters) * 100),
                        )

                        return (
                          <li key={member.member_id}>
                            <div className="line">
                              <span className="person">
                                {member.profiles?.avatar_url ? (
                                  <img
                                    className="avatar sm"
                                    src={member.profiles.avatar_url}
                                    alt={`${member.profiles.display_name || 'Member'} avatar`}
                                  />
                                ) : (
                                  <span className="avatar-fallback sm">
                                    {initialsFor(member.profiles?.display_name || 'Member')}
                                  </span>
                                )}
                                {member.profiles?.display_name || 'Member'}
                              </span>
                              <span className="muted">
                                {progressValue} / {selectedSession.total_chapters} chapters
                              </span>
                            </div>
                            <div className="progress-track">
                              <div className="progress-fill" style={{ width: `${percent}%` }} />
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  </article>
                </div>

                <article className="sub-panel">
                  <h3>Discussion</h3>
                  <form className="stack" onSubmit={onPostComment}>
                    <textarea
                      rows={3}
                      value={commentInput}
                      onChange={(event) => setCommentInput(event.target.value)}
                      placeholder="Share your thoughts on this book..."
                    />
                    <button className="primary" type="submit">
                      Post Comment
                    </button>
                  </form>

                  <ul className="comment-list">
                    {(details?.comments ?? []).map((comment) => {
                      const byEmoji = new Map<string, number>()
                      for (const reaction of details?.reactions ?? []) {
                        if (reaction.comment_id !== comment.id) continue
                        byEmoji.set(reaction.emoji, (byEmoji.get(reaction.emoji) || 0) + 1)
                      }

                      const isEditing = editingCommentId === comment.id
                      const isMine = comment.member_id === authSession.user.id

                      return (
                        <li key={comment.id} className="comment-item">
                          <div className="line">
                            <strong className="person">
                              {comment.profiles?.avatar_url ? (
                                <img
                                  className="avatar sm"
                                  src={comment.profiles.avatar_url}
                                  alt={`${comment.profiles.display_name || 'Member'} avatar`}
                                />
                              ) : (
                                <span className="avatar-fallback sm">
                                  {initialsFor(comment.profiles?.display_name || 'Member')}
                                </span>
                              )}
                              {comment.profiles?.display_name || 'Member'}
                            </strong>
                            <span className="muted">{formatDate(comment.created_at)}</span>
                          </div>

                          {isEditing ? (
                            <form
                              className="stack"
                              onSubmit={(event) => {
                                event.preventDefault()
                                void onSaveCommentEdit(comment.id)
                              }}
                            >
                              <textarea
                                rows={2}
                                value={editingCommentInput}
                                onChange={(event) => setEditingCommentInput(event.target.value)}
                                required
                              />
                              <div className="action-row">
                                <button className="primary" type="submit">
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCommentId(null)
                                    setEditingCommentInput('')
                                  }}
                                >
                                  Cancel
                                </button>
                              </div>
                            </form>
                          ) : (
                            <p>{comment.body}</p>
                          )}

                          <div className="reaction-row">
                            {REACTIONS.map((emoji) => {
                              const count = byEmoji.get(emoji) || 0
                              const active = (details?.reactions ?? []).some(
                                (reaction) =>
                                  reaction.comment_id === comment.id &&
                                  reaction.member_id === authSession.user.id &&
                                  reaction.emoji === emoji,
                              )
                              return (
                                <button
                                  key={`${comment.id}-${emoji}`}
                                  className={`reaction ${active ? 'active' : ''}`}
                                  onClick={() => void onToggleReaction(comment.id, emoji)}
                                  type="button"
                                >
                                  {emoji} {count > 0 ? count : ''}
                                </button>
                              )
                            })}
                          </div>

                          {isMine && !isEditing ? (
                            <div className="action-row">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCommentId(comment.id)
                                  setEditingCommentInput(comment.body)
                                }}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => void onDeleteComment(comment.id)}
                                className="danger"
                              >
                                Delete
                              </button>
                            </div>
                          ) : null}
                        </li>
                      )
                    })}
                  </ul>
                </article>
              </>
            )}
          </section>
        </main>
      )}
    </div>
  )
}

export default App
