import { Link, Navigate, useLocation } from 'react-router-dom'
import { ShieldAlert } from 'lucide-react'
import { useAuth } from '../context/useAuth.js'

function ProtectedRoute({ children, allowedRoles }) {
  const { user, isAuthenticated, isLoading, isLoggingOut } = useAuth()
  const location = useLocation()

  if (isLoading) {
    return (
      <div className="status-page">
        <div className="status-card">
          <div className="loading-spinner" aria-hidden="true" />
          <p>Verifying your session...</p>
        </div>
      </div>
    )
  }

  if (!isAuthenticated) {
    return (
      <Navigate
        to="/login"
        state={isLoggingOut ? null : { from: `${location.pathname}${location.search}` }}
        replace
      />
    )
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    const fallbackRoute =
      user.role === 'employer' || user.role === 'admin'
        ? '/employer/dashboard'
        : '/my-applications'

    return (
      <div className="status-page">
        <div className="status-card">
          <ShieldAlert size={40} className="status-icon-warn" />
          <h2>Access Restricted</h2>
          <p>
            Your account role ({user.role.replace('_', ' ')}) does not have permission to view this page.
          </p>
          <div className="status-actions">
            <Link to={fallbackRoute} className="apply-btn">
              Go to Your Dashboard
            </Link>
            <Link to="/jobs" className="btn-secondary">
              Browse Jobs
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return children
}

export default ProtectedRoute
