// Khóa công khai của OMS (ES256, P-256). Chỉ dùng để kiểm tra chữ ký vé đăng nhập; khóa riêng nằm trên server OMS.
const OMS_PUBLIC_KEY = {"kty": "EC", "crv": "P-256", "x": "Fjr32BsaZkXhYHTg5Dhp1mYwNr6qHBIMPfQsP0z380c", "y": "UxCBJ1IaZ_POu84OvEMoUhASycG_1k5cN4PAz6vDI64"}
const USED_KEY = 'hrmspeego.usedSsoTokens'

const fromBase64Url = value => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0))

/** Kiểm tra vé do OMS cấp; trả về email. Vé dùng một lần trên trình duyệt này và hết hạn sau 60 giây. */
export async function verifyOmsSsoToken(token) {
  const invalid = new Error('Vé đăng nhập từ OMS không hợp lệ hoặc đã hết hạn.')
  const parts = String(token || '').split('.')
  if (parts.length !== 3) throw invalid
  const key = await crypto.subtle.importKey('jwk', OMS_PUBLIC_KEY, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  if (!await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromBase64Url(parts[2]), signed)) throw invalid
  let claims
  try { claims = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[1]))) } catch { throw invalid }
  if (claims.aud !== 'hrm' || claims.iss !== 'oms' || !claims.sub || !claims.jti) throw invalid
  if (!(claims.exp > Date.now() / 1000)) throw invalid
  try {
    const used = JSON.parse(localStorage.getItem(USED_KEY) || '[]').filter(item => item.exp > Date.now() / 1000)
    if (used.some(item => item.jti === claims.jti)) throw invalid
    localStorage.setItem(USED_KEY, JSON.stringify([...used, { jti: claims.jti, exp: claims.exp }]))
  } catch (error) {
    if (error === invalid) throw invalid
  }
  return String(claims.sub).trim().toLowerCase()
}
