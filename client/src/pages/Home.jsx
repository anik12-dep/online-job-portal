import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Search, MapPin, ArrowRight } from 'lucide-react'
import { fetchJobs } from '../api/jobs.api.js'
import CompanyLogo from '../components/CompanyLogo.jsx'

function Home() {
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [location, setLocation] = useState('')
  const [featuredJobs, setFeaturedJobs] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()

    async function loadFeaturedJobs() {
      setLoading(true)
      setError('')
      try {
        const res = await fetchJobs(
          { featured: true, limit: 3 },
          { signal: controller.signal }
        )
        setFeaturedJobs(res?.data?.jobs || [])
      } catch (err) {
        if (err.name !== 'AbortError') {
          setError(err.message || 'Unable to load featured jobs right now.')
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    loadFeaturedJobs()
    return () => controller.abort()
  }, [])

  const handleHeroSearch = (e) => {
    e.preventDefault()
    const params = new URLSearchParams()
    if (search.trim()) params.set('search', search.trim())
    if (location.trim()) params.set('location', location.trim())
    const query = params.toString()
    navigate(query ? `/jobs?${query}` : '/jobs')
  }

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

          <form className="search-box" onSubmit={handleHeroSearch}>
            <div className="search-input">
              <Search size={20} />
              <input
                type="text"
                placeholder="Job title or keyword"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className="search-input">
              <MapPin size={20} />
              <input
                type="text"
                placeholder="Location"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
              />
            </div>

            <button type="submit" className="search-btn search-btn-submit">
              Search Jobs
            </button>
          </form>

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

        {loading && (
          <div className="inline-status">Loading featured opportunities...</div>
        )}

        {!loading && error && (
          <div className="inline-status inline-status-error">{error}</div>
        )}

        {!loading && !error && featuredJobs.length === 0 && (
          <div className="no-jobs">
            <h3>No Featured Jobs Yet</h3>
            <p>Browse all available openings to find your next role.</p>
            <Link to="/jobs" className="apply-btn">
              Browse All Jobs
            </Link>
          </div>
        )}

        {!loading && !error && featuredJobs.length > 0 && (
          <div className="job-container">
            {featuredJobs.map((job) => (
              <div className="job-card" key={job._id}>
                <CompanyLogo
                  company={job.company}
                  companyLogoKey={job.companyLogoKey}
                  variant="featured"
                />
                <h3>{job.title}</h3>
                <p className="company-name">{job.company}</p>
                <div className="job-info">
                  <span>{job.type}</span>
                  <span>{job.location}</span>
                </div>
                <h4>{job.salary} / month</h4>
                <Link to={`/job/${job._id}`} className="apply-btn">
                  View Details
                </Link>
              </div>
            ))}
          </div>
        )}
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
