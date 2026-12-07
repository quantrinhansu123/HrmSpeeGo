// SSO vào HRM từ SpeeGo OMS: xác minh mã ký HMAC rồi mở magiclink của Supabase Auth
// để trình duyệt tự tạo phiên (không cần mật khẩu, không chuyển mật khẩu giữa hai ứng dụng).
// Cần hai env trên Vercel: HCNS_SSO_SECRET (giống bên SpeeGo) và SUPABASE_SERVICE_ROLE_KEY.

const { createHmac, timingSafeEqual } = require('node:crypto')
const { createClient } = require('@supabase/supabase-js')

const TTL_MS = 60 * 1000
const URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL
const SERVICE_ROLE = process.env.SUPABASE_SERVICE_ROLE_KEY
const SECRET = process.env.HCNS_SSO_SECRET

const b64 = (input) => Buffer.from(input).toString('base64url')
const safePath = (value) => {
  if (typeof value !== 'string') return '/employees'
  if (!value.startsWith('/') || value.startsWith('//')) return '/employees'
  return value
}

function verifyToken(token) {
  if (!SECRET || !token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null
  const [payload, sig] = parts
  const expected = createHmac('sha256', SECRET).update(payload).digest('base64url')
  const left = Buffer.from(expected)
  const right = Buffer.from(sig)
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null
  let parsed
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  const email = typeof parsed.email === 'string' ? parsed.email.trim().toLowerCase() : ''
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null
  const exp = Number(parsed.exp)
  if (!Number.isFinite(exp) || Date.now() > exp) return null
  return email
}

module.exports = async function handler(request, response) {
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET')
    return response.status(405).json({ error: 'Phương thức không được hỗ trợ' })
  }
  if (!URL || !SERVICE_ROLE) {
    return response.status(503).json({ error: 'Chưa cấu hình Supabase cho HRM' })
  }

  const email = verifyToken(request.query.token)
  if (!email) {
    return response.redirect(302, '/login?error=sso')
  }

  const next = safePath(request.query.next)
  const redirectTo = `${URL.replace(/\/$/, '')}${next}`
  const supabase = createClient(URL, SERVICE_ROLE, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  try {
    const { data, error } = await supabase.auth.admin.generateLink({
      type: 'magiclink',
      email,
      options: { redirectTo },
    })
    if (error || !data?.properties?.action_link) {
      throw error || new Error('Không tạo được liên kết đăng nhập')
    }
    return response.redirect(302, data.properties.action_link)
  } catch {
    return response.redirect(302, '/login?error=sso')
  }
}
