
import { Link } from 'react-router-dom'
import { BriefcaseBusiness } from 'lucide-react'

function Navbar() {
  return (
    <nav className="navbar">
      <Link to="/" className="logo">
        <BriefcaseBusiness size={26} />
        <span>JobNest.</span>
      </Link>

      <div className="nav-links">
        <Link to="/">Home</Link>
        <Link to="/jobs">Jobs</Link>
        <Link to="/login">Login</Link>
        <Link to="/register" className="signup-btn">
          Sign Up
        </Link>
      </div>
    </nav>
  )
}

export default Navbar

