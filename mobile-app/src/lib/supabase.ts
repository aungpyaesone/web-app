import AsyncStorage from '@react-native-async-storage/async-storage'

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL
const SUPABASE_KEY = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY

export const hasSupabaseConfig = Boolean(SUPABASE_URL && SUPABASE_KEY)

export type AuthSession = {
  access_token: string
  refresh_token?: string
  user: {
    id: string
    email?: string
  }
}

const SESSION_STORAGE_KEY = 'books_friends_mobile_session'

function requireConfig(): { url: string; key: string } {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error('Missing Supabase env vars.')
  }
  return { url: SUPABASE_URL, key: SUPABASE_KEY }
}

async function parseResponse<T>(res: Response): Promise<T> {
  const text = await res.text()
  const data = text ? (JSON.parse(text) as unknown) : null

  if (!res.ok) {
    const message =
      typeof data === 'object' &&
      data !== null &&
      'msg' in data &&
      typeof (data as { msg: unknown }).msg === 'string'
        ? (data as { msg: string }).msg
        : typeof data === 'object' &&
            data !== null &&
            'message' in data &&
            typeof (data as { message: unknown }).message === 'string'
          ? (data as { message: string }).message
          : `Request failed (${res.status})`

    throw new Error(message)
  }

  return data as T
}

export async function getStoredSession(): Promise<AuthSession | null> {
  const raw = await AsyncStorage.getItem(SESSION_STORAGE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as AuthSession
  } catch {
    await AsyncStorage.removeItem(SESSION_STORAGE_KEY)
    return null
  }
}

export async function storeSession(session: AuthSession | null): Promise<void> {
  if (!session) {
    await AsyncStorage.removeItem(SESSION_STORAGE_KEY)
    return
  }
  await AsyncStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session))
}

export async function signUp(email: string, password: string): Promise<void> {
  const { url, key } = requireConfig()
  const res = await fetch(`${url}/auth/v1/signup`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  })
  await parseResponse<unknown>(res)
}

export async function signIn(email: string, password: string): Promise<AuthSession> {
  const { url, key } = requireConfig()
  const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
  })
  return parseResponse<AuthSession>(res)
}

export async function getUser(accessToken: string): Promise<{ id: string; email?: string }> {
  const { url, key } = requireConfig()
  const res = await fetch(`${url}/auth/v1/user`, {
    headers: {
      apikey: key,
      Authorization: `Bearer ${accessToken}`,
    },
  })
  return parseResponse<{ id: string; email?: string }>(res)
}

export async function restSelect<T>(
  table: string,
  accessToken: string,
  query: string,
): Promise<T[]> {
  const { url, key } = requireConfig()
  const res = await fetch(`${url}/rest/v1/${table}?${query}`, {
    headers: {
      apikey: key,
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  })
  return parseResponse<T[]>(res)
}

export async function restInsert<T>(
  table: string,
  accessToken: string,
  payload: Record<string, unknown> | Record<string, unknown>[],
  query = '',
  extraPrefer?: string,
): Promise<T[]> {
  const { url, key } = requireConfig()
  const endpoint = query ? `${url}/rest/v1/${table}?${query}` : `${url}/rest/v1/${table}`
  const prefer = extraPrefer ? `return=representation,${extraPrefer}` : 'return=representation'

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Prefer: prefer,
    },
    body: JSON.stringify(payload),
  })

  return parseResponse<T[]>(res)
}

export async function restPatch<T>(
  table: string,
  accessToken: string,
  query: string,
  payload: Record<string, unknown>,
): Promise<T[]> {
  const { url, key } = requireConfig()
  const res = await fetch(`${url}/rest/v1/${table}?${query}`, {
    method: 'PATCH',
    headers: {
      apikey: key,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: JSON.stringify(payload),
  })
  return parseResponse<T[]>(res)
}

export async function restDelete(
  table: string,
  accessToken: string,
  query: string,
): Promise<void> {
  const { url, key } = requireConfig()
  const res = await fetch(`${url}/rest/v1/${table}?${query}`, {
    method: 'DELETE',
    headers: {
      apikey: key,
      Authorization: `Bearer ${accessToken}`,
      Prefer: 'return=minimal',
    },
  })

  if (!res.ok) {
    await parseResponse<unknown>(res)
  }
}

export function getPublicObjectUrl(bucket: string, path: string): string {
  const { url } = requireConfig()
  const cleanPath = path
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/')
  return `${url}/storage/v1/object/public/${bucket}/${cleanPath}`
}

export async function uploadStorageObjectFromUri(
  bucket: string,
  path: string,
  fileUri: string,
  mimeType: string,
  accessToken: string,
): Promise<void> {
  const { url, key } = requireConfig()
  const cleanPath = path
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/')

  const formData = new FormData()
  formData.append('file', {
    uri: fileUri,
    name: path.split('/').pop() || 'upload.jpg',
    type: mimeType,
  } as unknown as Blob)

  const res = await fetch(`${url}/storage/v1/object/${bucket}/${cleanPath}`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${accessToken}`,
      'x-upsert': 'true',
    },
    body: formData,
  })

  if (!res.ok) {
    await parseResponse<unknown>(res)
  }
}
