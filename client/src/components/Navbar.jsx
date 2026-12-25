import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { BriefcaseBusiness, LogOut } from 'lucide-react'
import { toast } from 'react-toastify'
import { useAuth } from '../context/useAuth.js'

function Navbar() {
  const { user, isAuthenticated, isLoading, logout } = useAuth()
  const [loggingOut, setLoggingOut] = useState(false)
  const navigate = useNavigate()

  const handleLogout = async () => {
    setLoggingOut(true)
    try {
      navigate('/login', { replace: true, state: null })
      await logout()
      toast.info('You have been logged out.')
    } catch {
      toast.error('Failed to log out cleanly.')
    } finally {
      setLoggingOut(false)
    }
  }

  return (
    <nav className="navbar">
      <Link to="/" className="logo">
        <BriefcaseBusiness size={26} />
        <span>JobNest.</span>
      </Link>

      <div className="nav-links">
        <Link to="/">Home</Link>
        <Link to="/jobs">Jobs</Link>

        {!isLoading && !isAuthenticated && (
          <>
            <Link to="/login">Login</Link>
            <Link to="/register" className="signup-btn">
              Sign Up
            </Link>
          </>
        )}

        {!isLoading && isAuthenticated && (
          <>
            {user.role === 'job_seeker' && (
              <Link to="/my-applications">My Applications</Link>
            )}
            {(user.role === 'employer' || user.role === 'admin') && (
              <Link to="/employer/dashboard">Dashboard</Link>
            )}
            <span className="nav-user-pill" title={user.email}>
              {user.name}
            </span>
            <button
              type="button"
              className="nav-logout-btn"
              onClick={handleLogout}
              disabled={loggingOut}
            >
              <LogOut size={16} />
              {loggingOut ? 'Logging out...' : 'Logout'}
            </button>
          </>
        )}
      </div>
    </nav>
  )
}

export default Navbar
