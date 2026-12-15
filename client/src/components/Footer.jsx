
import { Link } from 'react-router-dom'
import { BriefcaseBusiness, Mail, MapPin, Phone } from 'lucide-react'

function Footer() {
  return (
    <footer className="footer">
      <div className="footer-container">

        <div className="footer-about">
          <Link to="/" className="footer-logo">
            <BriefcaseBusiness size={27} />
            <span>JobNest.</span>
          </Link>

          <p>
            Find your dream job and build your future.
            Discover opportunities that match your skills
            and career goals.
          </p>
        </div>

        <div className="footer-links">
          <h3>Quick Links</h3>
          <Link to="/">Home</Link>
          <Link to="/jobs">Browse Jobs</Link>
        </div>

        <div className="footer-contact">
          <h3>Contact Us</h3>
          <p><Mail size={17} /> support@jobnest.com</p>
          <p><Phone size={17} /> +880 1234-567890</p>
          <p><MapPin size={17} /> Dhaka, Bangladesh</p>
        </div>

      </div>

      <div className="footer-bottom">
        <p>© {new Date().getFullYear()} JobNest. All rights reserved.</p>
        <p>Designed with care for your career.</p>
      </div>
    </footer>
  )
}

export default Footer

