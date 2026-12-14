import { useAuthStore } from '../stores/auth'

const apiUrl = import.meta.env.VITE_API_URL

// Error de l'API amb el codi HTTP i el detail que retorna FastAPI
export class ApiError extends Error {
  constructor(status, detail) {
    super(detail)
    this.name = 'ApiError'
    this.status = status
  }
}

// Petició al backend amb el token de la sessió de Supabase (el backend el valida a deps.py)
async function request(path, init = {}) {
  const authStore = useAuthStore()
  const token = authStore.session?.access_token
  if (!token) throw new ApiError(401, 'Cal iniciar sessió')

  const response = await fetch(`${apiUrl}${path}`, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${token}` },
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    // FastAPI retorna el detail com a text, o com a llista si la validació de Pydantic falla
    const detail = typeof body?.detail === 'string' ? body.detail : 'Error del servidor'
    throw new ApiError(response.status, detail)
  }
  return body
}

export const apiGet = (path) => request(path)

// Envia el cos en JSON. Les capçaleres extra són per a dades que no van al cos, com el PIN (X-PIN)
const sendJson = (method) => (path, data, headers = {}) =>
  request(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(data),
  })

export const apiPost = sendJson('POST')

export const apiPut = sendJson('PUT')

export const apiPatch = sendJson('PATCH')

// El backend respon 204, sense cos: retorna null
export const apiDelete = (path) => request(path, { method: 'DELETE' })
