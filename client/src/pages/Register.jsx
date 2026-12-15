
import { Link } from 'react-router-dom'
import {
  BriefcaseBusiness,
  User,
  Mail,
  Lock,
  ArrowRight
} from 'lucide-react'

function Register() {
  const handleSubmit = (e) => {
    e.preventDefault()
    alert('Registration is currently a frontend demo.')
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

        <form className="auth-form" onSubmit={handleSubmit}>
          <label>Full Name</label>
          <div className="auth-input">
            <User size={19} />
            <input
              type="text"
              placeholder="Enter your full name"
              required
            />
          </div>

          <label>Email Address</label>
          <div className="auth-input">
            <Mail size={19} />
            <input
              type="email"
              placeholder="Enter your email"
              required
            />
          </div>

          <label>Password</label>
          <div className="auth-input">
            <Lock size={19} />
            <input
              type="password"
              placeholder="Create a password"
              minLength={6}
              required
            />
          </div>

          <label>Confirm Password</label>
          <div className="auth-input">
            <Lock size={19} />
            <input
              type="password"
              placeholder="Confirm your password"
              minLength={6}
              required
            />
          </div>

          <button type="submit" className="auth-submit">
            Create Account <ArrowRight size={18} />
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

