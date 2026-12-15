
import { Link } from 'react-router-dom'
import {
  BriefcaseBusiness,
  Mail,
  Lock,
  ArrowRight
} from 'lucide-react'

function Login() {
  const handleSubmit = (e) => {
    e.preventDefault()
    alert('Login is currently a frontend demo.')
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

        <form className="auth-form" onSubmit={handleSubmit}>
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
              placeholder="Enter your password"
              required
            />
          </div>

          <button type="submit" className="auth-submit">
            Login <ArrowRight size={18} />
          </button>
        </form>

        <p className="auth-switch">
          Don't have an account? <Link to="/register">Sign Up</Link>
        </p>

      </div>
    </div>
  )
}

export default Login

