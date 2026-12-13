
import { Link } from 'react-router-dom'
import { Search, MapPin, ArrowRight } from 'lucide-react'

function Home() {
  return (
    <div className="home">

      <section className="hero-section">
        <div className="home-hero-content">

          <span className="hero-tag">
            Find Your Dream Career
          </span>

          <h1>
            Find Your <span>Dream Job</span>
            <br />
            Build Your Future
          </h1>

          <p>
            Discover exciting career opportunities and
            find the perfect job that matches your skills.
          </p>

          <div className="search-box">
            <div className="search-input">
              <Search size={20} />
              <input
                type="text"
                placeholder="Job title or keyword"
              />
            </div>

            <div className="search-input">
              <MapPin size={20} />
              <input
                type="text"
                placeholder="Location"
              />
            </div>

            <Link to="/jobs" className="search-btn">
              Search Jobs
            </Link>
          </div>

          <div className="hero-note">
            Start your career journey with JobNest.
          </div>

        </div>
      </section>


      {/* Featured Jobs Section */}
      <section className="featured-section">
        <div className="section-heading">
          <span>CAREER OPPORTUNITIES</span>
          <h2>Featured Jobs</h2>
          <p>Explore the latest job opportunities for you.</p>
        </div>

        <div className="job-container">

          <div className="job-card">
            <div className="company-logo google-logo">
               <span>G</span>
               <strong>Google</strong>
               </div>
            <h3>Frontend Developer</h3>
            <p className="company-name">Google</p>
            <div className="job-info">
              <span>Full Time</span>
              <span>Dhaka</span>
            </div>
            <h4>$800 - $1200 / month</h4>
            <Link to="/jobs" className="apply-btn">
              View Details
            </Link>
          </div>

          <div className="job-card">
            <div className="company-logo microsoft-logo">
                <div className="ms-symbol">
              <i></i><i></i><i></i><i></i>
              </div>
               <strong>Microsoft</strong>
                </div>
            <h3>UI/UX Designer</h3>
            <p className="company-name">Microsoft</p>
            <div className="job-info">
              <span>Remote</span>
              <span>Bangladesh</span>
            </div>
            <h4>$700 - $1000 / month</h4>
            <Link to="/jobs" className="apply-btn">
              View Details
            </Link>
          </div>

          <div className="job-card">
            <div className="company-logo amazon-logo">
             <strong>amazon</strong>
             </div>
            <h3>Web Developer</h3>
            <p className="company-name">Amazon</p>
            <div className="job-info">
              <span>Full Time</span>
              <span>Dhaka</span>
            </div>
            <h4>$900 - $1300 / month</h4>
            <Link to="/jobs" className="apply-btn">
              View Details
            </Link>
          </div>

        </div>
      </section>


      <section className="home-bottom">
        <h2>Explore Opportunities</h2>
        <p>
          Your next career opportunity is just one step away.
        </p>

        <Link to="/jobs" className="explore-link">
          Explore Jobs <ArrowRight size={18} />
        </Link>
      </section>

    </div>
  )
}

export default Home

