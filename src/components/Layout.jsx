import { useEffect, useRef, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { isAccountingUser, isCoreStaffUser } from '../utils/staffAccess'
import Header from './Header'
import Sidebar from './Sidebar'
import TopHorizontalScrollbar from './TopHorizontalScrollbar'

const embedded = typeof window !== 'undefined' && window.self !== window.top

function Layout({ children }) {
  const location = useLocation()
  const { user } = useAuth()
  // Approvals keeps a mobile-first phone layout on small screens, but on desktop
  // it expands to a full-width workspace while still using the main sidebar.
  const isImmersive = location.pathname.startsWith('/approvals')
  const isAttendancePreview = location.pathname === '/bang-cong-preview'
  const isEmployee = ['/bang-cong', '/cham-cong-online', '/lich-su-cham-cong'].includes(location.pathname)
  const [menuOpen, setMenuOpen] = useState(false)
  const mainRef = useRef(null)
  const navigate = useNavigate()
  const isStaff = isCoreStaffUser(user)
  const isPersonalAttendance = String(user?.role || '').toLowerCase() === 'user' && !isAccountingUser(user)
  const homePath = isAccountingUser(user) && !isCoreStaffUser(user)
    ? '/bang-cong-preview'
    : (String(user?.role || '').toLowerCase() === 'user' ? '/cham-cong-online' : '/employees')
  const handleBack = () => {
    if (window.history.length > 1) navigate(-1)
    else navigate(homePath)
  }
  const handleReload = () => window.location.reload()
  const mobileLinks = [
    ...(user?.role === 'admin' ? [] : [{ to: '/cham-cong-online', icon: 'fa-camera', label: 'Chấm công' }]),
    { to: isPersonalAttendance ? '/bang-cong' : '/bang-cong-preview', icon: 'fa-calendar-check', label: 'Bảng công' },
    ...(isStaff ? [{ to: '/bang-phat', icon: 'fa-clipboard-check', label: 'Điểm chuyên cần' }] : []),
    { to: '/approvals', icon: 'fa-stamp', label: 'Đề xuất' }
  ]

  useEffect(() => {
    setMenuOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!menuOpen) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    document.body.classList.add('menu-open')
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.classList.remove('menu-open')
    }
  }, [menuOpen])

  // Khi HRM được nhúng trong OMS, OMS đã có menu riêng nên chỉ hiện phần nội dung trang.
  if (embedded) {
    return (
      <div className="app-shell app-shell--embedded">
        <div className="container">
          <main className="main" ref={mainRef}>{children}</main>
        </div>
      </div>
    )
  }

  return (
    <div className={`app-shell${menuOpen ? ' app-shell--menu-open' : ''}`}>
      <Header menuOpen={menuOpen} onMenuToggle={() => setMenuOpen((open) => !open)} />
      <nav className="mobile-priority-nav" aria-label="Truy cập nhanh">
        {mobileLinks.map(link => (
          <NavLink
            key={link.to}
            to={link.to}
            className={({ isActive }) => `mobile-priority-nav__link${isActive ? ' is-active' : ''}`}
          >
            <i className={`fas ${link.icon}`} aria-hidden="true"></i>
            <span>{link.label}</span>
          </NavLink>
        ))}
      </nav>
      <div
        className={`sidebar-backdrop${menuOpen ? ' is-visible' : ''}`}
        onClick={() => setMenuOpen(false)}
        aria-hidden={!menuOpen}
      />
      <div className={`container${isImmersive ? ' container--immersive container--approvals' : ''}${isEmployee ? ' container--employee' : ''}`}>
        <Sidebar open={menuOpen} onNavigate={() => setMenuOpen(false)} />
        <main className="main" ref={mainRef}>
          {children}
          {!isAttendancePreview && <TopHorizontalScrollbar containerRef={mainRef} position="bottom" />}
        </main>
      </div>
      <nav className="mobile-utility-nav" aria-label="Điều hướng nhanh">
        <button type="button" onClick={handleBack} aria-label="Quay lại">
          <i className="fas fa-arrow-left" aria-hidden="true"></i>
          <span>Back</span>
        </button>
        <button type="button" onClick={() => navigate(homePath)} aria-label="Trang chủ">
          <i className="fas fa-house" aria-hidden="true"></i>
          <span>Home</span>
        </button>
        <button type="button" onClick={handleReload} aria-label="Tải lại">
          <i className="fas fa-rotate-right" aria-hidden="true"></i>
          <span>Reload</span>
        </button>
      </nav>
    </div>
  )
}

export default Layout
