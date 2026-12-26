import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import {
  BriefcaseBusiness,
  Mail,
  Lock,
  ArrowRight,
} from 'lucide-react'
import { toast } from 'react-toastify'
import { useAuth } from '../context/useAuth.js'
import {
  getPostAuthLanding,
  getRoleDashboard,
  resolvePostAuthRedirect,
} from '../utils/authRedirect.js'

function Login() {
  const { login, user, isAuthenticated, isLoading, isLoggingOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  const [formData, setFormData] = useState({
    email: '',
    password: '',
  })
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [authRedirecting, setAuthRedirecting] = useState(false)

  if (!isLoading && !isLoggingOut && isAuthenticated && user && !submitting && !authRedirecting) {
    const target = resolvePostAuthRedirect(
      location.state?.from,
      user.role,
      getRoleDashboard(user.role)
    )
    return <Navigate to={target} replace />
  }

  const handleChange = (e) => {
    setFormData((prev) => ({
      ...prev,
      [e.target.name]: e.target.value,
    }))
    if (error) setError('')
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setSubmitting(true)

    try {
      const loggedInUser = await login(formData)
      setAuthRedirecting(true)
      toast.success(`Welcome back, ${loggedInUser.name}!`)

      const target = resolvePostAuthRedirect(
        location.state?.from,
        loggedInUser.role,
        getPostAuthLanding(loggedInUser.role)
      )
      navigate(target, { replace: true })
    } catch (err) {
      setError(err.message || 'Unable to log in. Please check your credentials.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">

        <Link to="/" className="auth-logo">
          <BriefcaseBusiness size={30} />
          <span>JobNest.</span>
        </Link>

        <div className="auth-heading">
          <h1>Welcome Back!</h1>
          <p>Login to continue your job search journey.</p>
        </div>

        {error && (
          <div className="form-alert form-alert-error" role="alert">
            {error}
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          <label htmlFor="login-email">Email Address</label>
          <div className="auth-input">
            <Mail size={19} />
            <input
              id="login-email"
              type="email"
              name="email"
              placeholder="Enter your email"
              value={formData.email}
              onChange={handleChange}
              required
              autoComplete="email"
            />
          </div>

          <label htmlFor="login-password">Password</label>
          <div className="auth-input">
            <Lock size={19} />
            <input
              id="login-password"
              type="password"
              name="password"
              placeholder="Enter your password"
              value={formData.password}
              onChange={handleChange}
              required
              autoComplete="current-password"
            />
          </div>

          <button type="submit" className="auth-submit" disabled={submitting}>
            {submitting ? 'Logging in...' : 'Login'} <ArrowRight size={18} />
          </button>
        </form>

        <p className="auth-switch">
          Don&apos;t have an account? <Link to="/register">Sign Up</Link>
        </p>

      </div>
    </div>
  )
}

export default Login
