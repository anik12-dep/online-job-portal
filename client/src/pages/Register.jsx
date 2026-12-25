import { useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import {
  BriefcaseBusiness,
  Building2,
  User,
  Mail,
  Lock,
  ArrowRight,
  UserCheck,
} from 'lucide-react'
import { toast } from 'react-toastify'
import { useAuth } from '../context/useAuth.js'

function Register() {
  const { register, user, isAuthenticated, isLoading } = useAuth()
  const navigate = useNavigate()

  const [formData, setFormData] = useState({
    name: '',
    email: '',
    role: 'job_seeker',
    companyName: '',
    password: '',
    confirmPassword: '',
  })
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState([])
  const [submitting, setSubmitting] = useState(false)

  if (!isLoading && isAuthenticated && user && !submitting) {
    const fallbackDashboard =
      user.role === 'employer' || user.role === 'admin'
        ? '/employer/dashboard'
        : '/my-applications'
    return <Navigate to={fallbackDashboard} replace />
  }

  const handleChange = (e) => {
    setFormData((prev) => ({
      ...prev,
      [e.target.name]: e.target.value,
    }))
    if (error) setError('')
    if (fieldErrors.length > 0) setFieldErrors([])
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setFieldErrors([])

    if (formData.password !== formData.confirmPassword) {
      setError('Passwords do not match.')
      return
    }

    setSubmitting(true)
    try {
      const payload = {
        name: formData.name.trim(),
        email: formData.email.trim(),
        password: formData.password,
        confirmPassword: formData.confirmPassword,
        role: formData.role,
        ...(formData.role === 'employer' && formData.companyName.trim()
          ? { profile: { companyName: formData.companyName.trim() } }
          : {}),
      }

      const user = await register(payload)
      toast.success('Account created successfully!')

      if (user.role === 'employer') {
        navigate('/employer/dashboard', { replace: true })
      } else {
        navigate('/jobs', { replace: true })
      }
    } catch (err) {
      setError(err.message || 'Registration failed. Please review your details.')
      if (Array.isArray(err.errors) && err.errors.length > 0) {
        setFieldErrors(err.errors)
      }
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
          <h1>Create Account</h1>
          <p>Join JobNest and find your dream job.</p>
        </div>

        {error && (
          <div className="form-alert form-alert-error" role="alert">
            <p>{error}</p>
            {fieldErrors.length > 0 && (
              <ul>
                {fieldErrors.map((item, idx) => (
                  <li key={`${item.field}-${idx}`}>{item.message}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          <label htmlFor="reg-name">Full Name</label>
          <div className="auth-input">
            <User size={19} />
            <input
              id="reg-name"
              type="text"
              name="name"
              placeholder="Enter your full name"
              value={formData.name}
              onChange={handleChange}
              minLength={2}
              required
              autoComplete="name"
            />
          </div>

          <label htmlFor="reg-email">Email Address</label>
          <div className="auth-input">
            <Mail size={19} />
            <input
              id="reg-email"
              type="email"
              name="email"
              placeholder="Enter your email"
              value={formData.email}
              onChange={handleChange}
              required
              autoComplete="email"
            />
          </div>

          <label htmlFor="reg-role">Account Type</label>
          <div className="auth-input">
            <UserCheck size={19} />
            <select
              id="reg-role"
              name="role"
              value={formData.role}
              onChange={handleChange}
              className="auth-select"
            >
              <option value="job_seeker">Job Seeker (Looking for jobs)</option>
              <option value="employer">Employer (Hiring talent)</option>
            </select>
          </div>

          {formData.role === 'employer' && (
            <>
              <label htmlFor="reg-company">Company Name (Optional)</label>
              <div className="auth-input">
                <Building2 size={19} />
                <input
                  id="reg-company"
                  type="text"
                  name="companyName"
                  placeholder="Enter your company name"
                  value={formData.companyName}
                  onChange={handleChange}
                />
              </div>
            </>
          )}

          <label htmlFor="reg-password">Password</label>
          <div className="auth-input">
            <Lock size={19} />
            <input
              id="reg-password"
              type="password"
              name="password"
              placeholder="Create a password"
              value={formData.password}
              onChange={handleChange}
              minLength={6}
              required
              autoComplete="new-password"
            />
          </div>

          <label htmlFor="reg-confirm-password">Confirm Password</label>
          <div className="auth-input">
            <Lock size={19} />
            <input
              id="reg-confirm-password"
              type="password"
              name="confirmPassword"
              placeholder="Confirm your password"
              value={formData.confirmPassword}
              onChange={handleChange}
              minLength={6}
              required
              autoComplete="new-password"
            />
          </div>

          <button type="submit" className="auth-submit" disabled={submitting}>
            {submitting ? 'Creating Account...' : 'Create Account'} <ArrowRight size={18} />
          </button>
        </form>

        <p className="auth-switch">
          Already have an account? <Link to="/login">Login</Link>
        </p>

      </div>
    </div>
  )
}

export default Register
