import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { isAccountingUser, isCoreStaffUser } from '../utils/staffAccess'
import LoadingSpinner from '../components/LoadingSpinner'

/** Nhận vé đăng nhập một lần từ OMS qua #token=..., đăng nhập rồi chuyển vào trang chính theo vai trò. */
function SsoLogin() {
  const { loginWithSso } = useAuth()
  const navigate = useNavigate()
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const params = new URLSearchParams(window.location.hash.slice(1))
    const token = params.get('token')
    // Trang đích do OMS yêu cầu: chỉ nhận đường dẫn nội bộ của HRM.
    const requested = params.get('to') || ''
    const target = /^\/[A-Za-z0-9/_-]*$/.test(requested) && !requested.startsWith('//') ? requested : ''
    // Xóa vé khỏi thanh địa chỉ ngay để không nằm lại trong lịch sử trình duyệt.
    window.history.replaceState(null, '', '/sso')
    if (!token) { navigate('/login', { replace: true }); return }
    loginWithSso(token)
      .then(profile => {
        if (target) navigate(target, { replace: true })
        else if (isAccountingUser(profile) && !isCoreStaffUser(profile)) navigate('/bang-cong-preview', { replace: true })
        else if (profile?.role === 'user') navigate('/bang-cong', { replace: true })
        else if (isCoreStaffUser(profile)) navigate('/employees', { replace: true })
        else navigate('/login', { replace: true })
      })
      .catch(() => navigate('/login', { replace: true }))
  }, [loginWithSso, navigate])

  return <LoadingSpinner />
}

export default SsoLogin
