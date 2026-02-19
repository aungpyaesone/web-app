import { useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'
import * as ImagePicker from 'expo-image-picker'
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator'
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
  uploadStorageObjectFromUri,
} from './src/lib/supabase'
import type { AuthSession } from './src/lib/supabase'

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

function Avatar({
  name,
  url,
  size = 28,
}: {
  name: string
  url?: string | null
  size?: number
}): JSX.Element {
  if (url) {
    return <Image source={{ uri: url }} style={[styles.avatar, { width: size, height: size }]} />
  }

  return (
    <View style={[styles.avatarFallback, { width: size, height: size }]}> 
      <Text style={styles.avatarFallbackText}>{initialsFor(name)}</Text>
    </View>
  )
}

function MobileApp(): JSX.Element {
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
  const [chapters, setChapters] = useState('12')
  const [visibility, setVisibility] = useState<'public' | 'private'>('public')

  const [progressInput, setProgressInput] = useState('0')
  const [commentInput, setCommentInput] = useState('')
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null)
  const [editingCommentInput, setEditingCommentInput] = useState('')
  const [currentPage, setCurrentPage] = useState<'sessions' | 'profile'>('sessions')

  useEffect(() => {
    const restore = async () => {
      const saved = await getStoredSession()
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
        await storeSession(restored)
      } catch {
        await storeSession(null)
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

    const id = setInterval(() => {
      void fetchSessionDetails(authSession.access_token, selectedSessionId)
        .then((result) => setDetails(result))
        .catch(() => undefined)
    }, 6000)

    return () => clearInterval(id)
  }, [authSession?.access_token, selectedSessionId, joinedSessionIds])

  useEffect(() => {
    if (!authSession) return
    const id = setInterval(() => {
      void loadSessions(authSession).catch(() => undefined)
    }, 12000)
    return () => clearInterval(id)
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
    setProgressInput(String(mine?.chapters_completed ?? 0))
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
      restSelect<{ session_id: string }>(
        'session_members',
        token,
        `select=session_id&member_id=eq.${userId}`,
      ),
    ])

    const joinedIds = memberships.map((item) => item.session_id)
    let joinedSessions: SessionRow[] = []

    if (joinedIds.length > 0) {
      joinedSessions = await restSelect<SessionRow>(
        'sessions',
        token,
        `select=id,created_by,book_title,book_author,total_chapters,visibility,created_at&id=in.(${joinedIds.join(',')})`,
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
      reactions = await restSelect<ReactionRow>(
        'comment_reactions',
        token,
        `select=comment_id,member_id,emoji&comment_id=in.(${comments.map((item) => item.id).join(',')})`,
      )
    }

    return { members, progress, comments, reactions }
  }

  const onAuthSubmit = async () => {
    if (!email || !password) return
    setAuthBusy(true)
    setAuthError('')

    try {
      if (authMode === 'signup') {
        await signUp(email.trim(), password)
      }
      const signed = await signIn(email.trim(), password)
      setAuthSession(signed)
      await storeSession(signed)
      setEmail('')
      setPassword('')
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Authentication failed.')
    } finally {
      setAuthBusy(false)
    }
  }

  const onSaveProfile = async () => {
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
      if (updated[0]) setProfile(updated[0])
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Could not update profile.')
    }
  }

  const onPickAvatar = async () => {
    if (!authSession?.access_token) return

    setDataError('')
    setAvatarUploadBusy(true)
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync()
      if (!permission.granted) {
        throw new Error('Photo library access is required to upload an avatar.')
      }

      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        quality: 1,
      })

      if (picked.canceled || picked.assets.length === 0) {
        setAvatarUploadBusy(false)
        return
      }

      const asset = picked.assets[0]
      const maxSide = Math.max(asset.width ?? 512, asset.height ?? 512)
      const scale = maxSide > 512 ? 512 / maxSide : 1
      const targetWidth = Math.max(1, Math.round((asset.width ?? 512) * scale))
      const targetHeight = Math.max(1, Math.round((asset.height ?? 512) * scale))

      const manipulated = await manipulateAsync(
        asset.uri,
        [{ resize: { width: targetWidth, height: targetHeight } }],
        { compress: 0.86, format: SaveFormat.JPEG },
      )

      const path = `${authSession.user.id}/avatar.jpg`
      await uploadStorageObjectFromUri(
        AVATAR_BUCKET,
        path,
        manipulated.uri,
        'image/jpeg',
        authSession.access_token,
      )

      const avatarUrl = `${getPublicObjectUrl(AVATAR_BUCKET, path)}?t=${Date.now()}`
      const updated = await restPatch<Profile>(
        'profiles',
        authSession.access_token,
        `id=eq.${authSession.user.id}`,
        { avatar_url: avatarUrl },
      )
      if (updated[0]) setProfile(updated[0])
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Could not upload avatar.')
    } finally {
      setAvatarUploadBusy(false)
    }
  }

  const onCreateSession = async () => {
    if (!authSession?.access_token) return
    const cleanTitle = title.trim()
    const cleanAuthor = author.trim()
    const totalChapters = Number(chapters)
    if (!cleanTitle || !cleanAuthor || !Number.isFinite(totalChapters) || totalChapters <= 0) {
      return
    }

    try {
      const created = await restInsert<SessionRow>('sessions', authSession.access_token, {
        book_title: cleanTitle,
        book_author: cleanAuthor,
        total_chapters: totalChapters,
        visibility,
      })
      const newSession = created[0]
      if (!newSession) throw new Error('Session creation failed.')

      await restInsert<SessionMemberRow>('session_members', authSession.access_token, {
        session_id: newSession.id,
      })

      setTitle('')
      setAuthor('')
      setChapters('12')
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
      await restInsert(
        'session_members',
        authSession.access_token,
        { session_id: sessionId },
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

  const onSaveProgress = async () => {
    if (!authSession?.access_token || !selectedSession) return
    const value = Number(progressInput)
    const safe = Math.max(0, Math.min(Number.isFinite(value) ? value : 0, selectedSession.total_chapters))

    try {
      await restInsert(
        'progress_updates',
        authSession.access_token,
        {
          session_id: selectedSession.id,
          member_id: authSession.user.id,
          chapters_completed: safe,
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

  const onPostComment = async () => {
    if (!authSession?.access_token || !selectedSession) return
    const body = commentInput.trim()
    if (!body) return

    try {
      await restInsert('comments', authSession.access_token, {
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
      await restPatch(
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
        await restInsert('comment_reactions', authSession.access_token, {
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

  const signOutCurrent = async () => {
    await storeSession(null)
    setAuthSession(null)
    setCurrentPage('sessions')
    setDataError('')
    setAuthError('')
  }

  if (!hasSupabaseConfig) {
    return (
      <SafeAreaView style={styles.center}>
        <Text style={styles.title}>Books & Friends</Text>
        <Text style={styles.muted}>Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY</Text>
      </SafeAreaView>
    )
  }

  if (authLoading) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color="#1c7ed6" />
      </SafeAreaView>
    )
  }

  if (!authSession) {
    return (
      <SafeAreaView style={styles.screen}>
        <StatusBar style="dark" />
        <View style={styles.authCard}>
          <Text style={styles.title}>Books & Friends</Text>
          <Text style={styles.muted}>Read together. Track chapters. Discuss.</Text>

          <View style={styles.authToggle}>
            <Pressable
              style={[styles.tabButton, authMode === 'signin' && styles.tabButtonActive]}
              onPress={() => setAuthMode('signin')}
            >
              <Text style={styles.tabButtonText}>Sign In</Text>
            </Pressable>
            <Pressable
              style={[styles.tabButton, authMode === 'signup' && styles.tabButtonActive]}
              onPress={() => setAuthMode('signup')}
            >
              <Text style={styles.tabButtonText}>Sign Up</Text>
            </Pressable>
          </View>

          <TextInput
            style={styles.input}
            placeholder="Email"
            keyboardType="email-address"
            autoCapitalize="none"
            value={email}
            onChangeText={setEmail}
          />
          <TextInput
            style={styles.input}
            placeholder="Password"
            secureTextEntry
            value={password}
            onChangeText={setPassword}
          />

          <Pressable style={styles.primaryButton} onPress={() => void onAuthSubmit()} disabled={authBusy}>
            <Text style={styles.primaryButtonText}>{authBusy ? 'Working...' : 'Continue'}</Text>
          </Pressable>

          {authError ? <Text style={styles.errorText}>{authError}</Text> : null}
        </View>
      </SafeAreaView>
    )
  }

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.headerCard}>
          <View style={styles.headerIdentity}>
            <Avatar
              name={profile?.display_name || 'Reader'}
              url={profile?.avatar_url}
              size={42}
            />
            <View>
              <Text style={styles.title}>Books & Friends</Text>
              <Text style={styles.muted}>Welcome {profile?.display_name || authSession.user.email || 'Reader'}</Text>
            </View>
          </View>
          <View style={styles.rowGapSmall}>
            <View style={styles.pageNav}>
              <Pressable
                style={[styles.pageNavButton, currentPage === 'sessions' && styles.pageNavButtonActive]}
                onPress={() => setCurrentPage('sessions')}
              >
                <Text style={styles.pageNavText}>Sessions</Text>
              </Pressable>
              <Pressable
                style={[styles.pageNavButton, currentPage === 'profile' && styles.pageNavButtonActive]}
                onPress={() => setCurrentPage('profile')}
              >
                <Text style={styles.pageNavText}>Profile</Text>
              </Pressable>
            </View>
            <Pressable style={styles.secondaryButton} onPress={() => void signOutCurrent()}>
              <Text style={styles.secondaryButtonText}>Sign Out</Text>
            </Pressable>
          </View>
        </View>

        {dataError ? <Text style={styles.errorText}>{dataError}</Text> : null}

        {currentPage === 'profile' ? (
          <View style={styles.card}>
            <View style={styles.profileHero}>
              <Avatar name={profile?.display_name || 'Reader'} url={profile?.avatar_url} size={74} />
              <View>
                <Text style={styles.sectionTitle}>{profile?.display_name || 'Reader'}</Text>
                <Text style={styles.muted}>{authSession.user.email}</Text>
              </View>
            </View>

            <View style={styles.statsRow}>
              <View style={styles.statCard}>
                <Text style={styles.muted}>Joined</Text>
                <Text style={styles.statValue}>{joinedSessionIds.size}</Text>
              </View>
              <View style={styles.statCard}>
                <Text style={styles.muted}>Created</Text>
                <Text style={styles.statValue}>{createdSessionsCount}</Text>
              </View>
            </View>

            <Text style={styles.sectionTitle}>Profile Settings</Text>
            <TextInput
              style={styles.input}
              placeholder="Display name"
              value={profileNameInput}
              onChangeText={setProfileNameInput}
            />
            <Pressable style={styles.secondaryButton} onPress={() => void onSaveProfile()}>
              <Text style={styles.secondaryButtonText}>Update Name</Text>
            </Pressable>

            <Text style={styles.muted}>Avatar image will be resized to 512px and compressed.</Text>
            <Pressable
              style={styles.primaryButton}
              onPress={() => void onPickAvatar()}
              disabled={avatarUploadBusy}
            >
              <Text style={styles.primaryButtonText}>
                {avatarUploadBusy ? 'Uploading...' : 'Upload Avatar'}
              </Text>
            </Pressable>
          </View>
        ) : (
          <>
            <View style={styles.card}>
              <View style={styles.sectionHead}>
                <Text style={styles.sectionTitle}>Reading Sessions</Text>
                {isLoadingData ? <Text style={styles.muted}>Refreshing...</Text> : null}
              </View>

              {sessions.map((item) => {
                const joined = joinedSessionIds.has(item.id)
                const selected = selectedSessionId === item.id

                return (
                  <Pressable
                    key={item.id}
                    style={[styles.sessionCard, selected && styles.sessionCardSelected]}
                    onPress={() => setSelectedSessionId(item.id)}
                  >
                    <View style={styles.sectionHead}>
                      <Text style={styles.sessionTitle}>{item.book_title}</Text>
                      <Text style={[styles.badge, item.visibility === 'public' ? styles.public : styles.private]}>
                        {item.visibility}
                      </Text>
                    </View>
                    <Text style={styles.muted}>{item.book_author}</Text>
                    <Text style={styles.muted}>{item.total_chapters} chapters</Text>

                    <Pressable
                      style={joined ? styles.secondaryButton : styles.primaryButton}
                      onPress={() => void (joined ? onLeave(item.id) : onJoin(item.id))}
                    >
                      <Text style={joined ? styles.secondaryButtonText : styles.primaryButtonText}>
                        {joined ? 'Leave' : 'Join'}
                      </Text>
                    </Pressable>
                  </Pressable>
                )
              })}
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Create Session</Text>
              <TextInput style={styles.input} placeholder="Book title" value={title} onChangeText={setTitle} />
              <TextInput style={styles.input} placeholder="Author" value={author} onChangeText={setAuthor} />
              <TextInput
                style={styles.input}
                placeholder="Total chapters"
                keyboardType="numeric"
                value={chapters}
                onChangeText={setChapters}
              />
              <View style={styles.visibilityRow}>
                <Pressable
                  style={[styles.tabButton, visibility === 'public' && styles.tabButtonActive]}
                  onPress={() => setVisibility('public')}
                >
                  <Text style={styles.tabButtonText}>Public</Text>
                </Pressable>
                <Pressable
                  style={[styles.tabButton, visibility === 'private' && styles.tabButtonActive]}
                  onPress={() => setVisibility('private')}
                >
                  <Text style={styles.tabButtonText}>Private</Text>
                </Pressable>
              </View>
              <Pressable style={styles.primaryButton} onPress={() => void onCreateSession()}>
                <Text style={styles.primaryButtonText}>Create Session</Text>
              </Pressable>
            </View>

            <View style={styles.card}>
              {!selectedSession ? (
                <Text style={styles.muted}>Select a session to view progress and discussion.</Text>
              ) : !joinedSessionIds.has(selectedSession.id) ? (
                <Text style={styles.muted}>Join this session to view members, progress, and discussion.</Text>
              ) : (
                <>
                  <Text style={styles.sectionTitle}>{selectedSession.book_title}</Text>
                  <Text style={styles.muted}>
                    {selectedSession.book_author} • {selectedSession.total_chapters} chapters
                  </Text>

                  <View style={styles.subCard}>
                    <Text style={styles.subTitle}>Your Progress</Text>
                    <View style={styles.row}>
                      <TextInput
                        style={[styles.input, styles.grow]}
                        keyboardType="numeric"
                        value={progressInput}
                        onChangeText={setProgressInput}
                      />
                      <Pressable style={styles.primaryButtonSm} onPress={() => void onSaveProgress()}>
                        <Text style={styles.primaryButtonText}>Save</Text>
                      </Pressable>
                    </View>
                  </View>

                  <View style={styles.subCard}>
                    <Text style={styles.subTitle}>Members Progress</Text>
                    {(details?.members ?? []).map((member) => {
                      const p =
                        details?.progress.find((row) => row.member_id === member.member_id)
                          ?.chapters_completed ?? 0
                      const pct = Math.min(100, Math.round((p / selectedSession.total_chapters) * 100))
                      const name = member.profiles?.display_name || 'Member'

                      return (
                        <View key={member.member_id} style={styles.progressRowItem}>
                          <View style={styles.sectionHead}>
                            <View style={styles.inlineIdentity}>
                              <Avatar name={name} url={member.profiles?.avatar_url} size={22} />
                              <Text>{name}</Text>
                            </View>
                            <Text style={styles.muted}>
                              {p} / {selectedSession.total_chapters}
                            </Text>
                          </View>
                          <View style={styles.progressTrack}>
                            <View style={[styles.progressFill, { width: `${pct}%` }]} />
                          </View>
                        </View>
                      )
                    })}
                  </View>

                  <View style={styles.subCard}>
                    <Text style={styles.subTitle}>Discussion</Text>
                    <TextInput
                      style={[styles.input, styles.textArea]}
                      multiline
                      value={commentInput}
                      onChangeText={setCommentInput}
                      placeholder="Share your thoughts..."
                    />
                    <Pressable style={styles.primaryButton} onPress={() => void onPostComment()}>
                      <Text style={styles.primaryButtonText}>Post Comment</Text>
                    </Pressable>

                    {(details?.comments ?? []).map((comment) => {
                      const byEmoji = new Map<string, number>()
                      for (const reaction of details?.reactions ?? []) {
                        if (reaction.comment_id !== comment.id) continue
                        byEmoji.set(reaction.emoji, (byEmoji.get(reaction.emoji) || 0) + 1)
                      }

                      const isMine = comment.member_id === authSession.user.id
                      const isEditing = editingCommentId === comment.id
                      const commentName = comment.profiles?.display_name || 'Member'

                      return (
                        <View key={comment.id} style={styles.commentCard}>
                          <View style={styles.sectionHead}>
                            <View style={styles.inlineIdentity}>
                              <Avatar name={commentName} url={comment.profiles?.avatar_url} size={22} />
                              <Text style={styles.bold}>{commentName}</Text>
                            </View>
                            <Text style={styles.muted}>{formatDate(comment.created_at)}</Text>
                          </View>

                          {isEditing ? (
                            <>
                              <TextInput
                                style={[styles.input, styles.textArea]}
                                multiline
                                value={editingCommentInput}
                                onChangeText={setEditingCommentInput}
                              />
                              <View style={styles.row}>
                                <Pressable
                                  style={styles.primaryButtonSm}
                                  onPress={() => void onSaveCommentEdit(comment.id)}
                                >
                                  <Text style={styles.primaryButtonText}>Save</Text>
                                </Pressable>
                                <Pressable
                                  style={styles.secondaryButtonSm}
                                  onPress={() => {
                                    setEditingCommentId(null)
                                    setEditingCommentInput('')
                                  }}
                                >
                                  <Text style={styles.secondaryButtonText}>Cancel</Text>
                                </Pressable>
                              </View>
                            </>
                          ) : (
                            <Text style={styles.commentBody}>{comment.body}</Text>
                          )}

                          <View style={styles.reactionRow}>
                            {REACTIONS.map((emoji) => {
                              const active = (details?.reactions ?? []).some(
                                (reaction) =>
                                  reaction.comment_id === comment.id &&
                                  reaction.member_id === authSession.user.id &&
                                  reaction.emoji === emoji,
                              )
                              return (
                                <Pressable
                                  key={`${comment.id}-${emoji}`}
                                  style={[styles.reactionPill, active && styles.reactionPillActive]}
                                  onPress={() => void onToggleReaction(comment.id, emoji)}
                                >
                                  <Text>
                                    {emoji} {byEmoji.get(emoji) || ''}
                                  </Text>
                                </Pressable>
                              )
                            })}
                          </View>

                          {isMine && !isEditing ? (
                            <View style={styles.row}>
                              <Pressable
                                style={styles.secondaryButtonSm}
                                onPress={() => {
                                  setEditingCommentId(comment.id)
                                  setEditingCommentInput(comment.body)
                                }}
                              >
                                <Text style={styles.secondaryButtonText}>Edit</Text>
                              </Pressable>
                              <Pressable
                                style={styles.dangerButtonSm}
                                onPress={() => void onDeleteComment(comment.id)}
                              >
                                <Text style={styles.dangerButtonText}>Delete</Text>
                              </Pressable>
                            </View>
                          ) : null}
                        </View>
                      )
                    })}
                  </View>
                </>
              )}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  )
}

export default function App(): JSX.Element {
  return (
    <SafeAreaProvider>
      <MobileApp />
    </SafeAreaProvider>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#f4f8ff',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 8,
  },
  container: {
    padding: 14,
    gap: 12,
  },
  authCard: {
    margin: 16,
    borderRadius: 18,
    backgroundColor: '#ffffff',
    padding: 16,
    gap: 10,
    borderWidth: 1,
    borderColor: '#dfe7f3',
  },
  headerCard: {
    borderRadius: 16,
    padding: 14,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#d9e3f2',
    gap: 10,
  },
  headerIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  rowGapSmall: {
    gap: 8,
  },
  pageNav: {
    flexDirection: 'row',
    backgroundColor: '#eef3fb',
    borderRadius: 999,
    padding: 4,
    gap: 4,
  },
  pageNavButton: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 999,
    flex: 1,
    alignItems: 'center',
  },
  pageNavButtonActive: {
    backgroundColor: '#ffffff',
  },
  pageNavText: {
    color: '#1b2430',
    fontWeight: '700',
  },
  card: {
    borderRadius: 16,
    padding: 14,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#dde6f4',
    gap: 10,
  },
  profileHero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  statCard: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e3eaf7',
    padding: 10,
    gap: 2,
    backgroundColor: '#f8fbff',
  },
  statValue: {
    fontSize: 24,
    fontWeight: '800',
    color: '#1f3556',
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: '#13243f',
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#1a2c49',
  },
  subTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1f3556',
  },
  muted: {
    color: '#5a6a85',
  },
  bold: {
    fontWeight: '700',
  },
  errorText: {
    color: '#b42318',
    fontWeight: '600',
  },
  authToggle: {
    flexDirection: 'row',
    gap: 6,
  },
  tabButton: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#d6deed',
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: '#f7faff',
  },
  tabButtonActive: {
    backgroundColor: '#e9f2ff',
    borderColor: '#84b8ef',
  },
  tabButtonText: {
    fontWeight: '700',
    color: '#183153',
  },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#ced8ea',
    backgroundColor: '#ffffff',
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#13243f',
  },
  textArea: {
    minHeight: 82,
    textAlignVertical: 'top',
  },
  primaryButton: {
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
    backgroundColor: '#1c7ed6',
  },
  primaryButtonSm: {
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 12,
    alignItems: 'center',
    backgroundColor: '#1c7ed6',
  },
  primaryButtonText: {
    color: '#ffffff',
    fontWeight: '800',
  },
  secondaryButton: {
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#cad7ec',
    backgroundColor: '#ffffff',
  },
  secondaryButtonSm: {
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#cad7ec',
    backgroundColor: '#ffffff',
  },
  secondaryButtonText: {
    color: '#1d3557',
    fontWeight: '700',
  },
  dangerButtonSm: {
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#f1c2bd',
    backgroundColor: '#fff7f7',
  },
  dangerButtonText: {
    color: '#b42318',
    fontWeight: '700',
  },
  sectionHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  grow: {
    flex: 1,
  },
  inlineIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  avatar: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#d9e4f3',
    backgroundColor: '#eaf1fb',
  },
  avatarFallback: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#d9e4f3',
    backgroundColor: '#eaf1fb',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarFallbackText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#355279',
  },
  sessionCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dde6f4',
    backgroundColor: '#ffffff',
    padding: 10,
    gap: 6,
  },
  sessionCardSelected: {
    borderColor: '#83b7ed',
    backgroundColor: '#f1f8ff',
  },
  sessionTitle: {
    fontWeight: '700',
    color: '#1a2f4d',
  },
  badge: {
    borderRadius: 999,
    paddingVertical: 3,
    paddingHorizontal: 8,
    fontSize: 12,
    overflow: 'hidden',
    textTransform: 'capitalize',
  },
  public: {
    backgroundColor: '#d9f8e9',
    color: '#0f766e',
  },
  private: {
    backgroundColor: '#fdf0c5',
    color: '#92400e',
  },
  visibilityRow: {
    flexDirection: 'row',
    gap: 8,
  },
  subCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e4ecf8',
    backgroundColor: '#fbfdff',
    padding: 10,
    gap: 8,
  },
  progressRowItem: {
    gap: 6,
    marginBottom: 8,
  },
  progressTrack: {
    width: '100%',
    height: 8,
    borderRadius: 999,
    backgroundColor: '#e7eef8',
    overflow: 'hidden',
  },
  progressFill: {
    height: 8,
    borderRadius: 999,
    backgroundColor: '#1a9d7b',
  },
  commentCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#dfe8f5',
    backgroundColor: '#ffffff',
    padding: 10,
    gap: 8,
    marginTop: 8,
  },
  commentBody: {
    color: '#192b48',
  },
  reactionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  reactionPill: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#d9e4f2',
    backgroundColor: '#f4f8ff',
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  reactionPillActive: {
    borderColor: '#8abdee',
    backgroundColor: '#e9f3ff',
  },
})
