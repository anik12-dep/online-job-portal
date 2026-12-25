import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { MapPin, Search, ChevronLeft, ChevronRight } from 'lucide-react'
import { fetchJobs } from '../api/jobs.api.js'
import CompanyLogo from '../components/CompanyLogo.jsx'

const JOB_TYPES = ['Full Time', 'Part Time', 'Remote', 'Contract', 'Internship']

function Jobs() {
  const [searchParams, setSearchParams] = useSearchParams()

  const activeSearch = searchParams.get('search') || ''
  const activeLocation = searchParams.get('location') || ''
  const activeType = searchParams.get('type') || ''
  const activePage = Math.max(1, Number(searchParams.get('page')) || 1)

  const [searchInput, setSearchInput] = useState(activeSearch)
  const [locationInput, setLocationInput] = useState(activeLocation)
  const [syncedUrlFilters, setSyncedUrlFilters] = useState({
    search: activeSearch,
    location: activeLocation,
  })

  if (
    syncedUrlFilters.search !== activeSearch ||
    syncedUrlFilters.location !== activeLocation
  ) {
    setSyncedUrlFilters({ search: activeSearch, location: activeLocation })
    setSearchInput(activeSearch)
    setLocationInput(activeLocation)
  }

  const [jobs, setJobs] = useState([])
  const [pagination, setPagination] = useState({
    total: 0,
    page: 1,
    totalPages: 1,
    hasNextPage: false,
    hasPrevPage: false,
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    async function loadJobs() {
      setLoading(true)
      setError('')
      try {
        const res = await fetchJobs(
          {
            search: activeSearch,
            location: activeLocation,
            type: activeType,
            page: activePage,
            limit: 6,
          },
          { signal: controller.signal }
        )

        setJobs(res?.data?.jobs || [])
        setPagination(
          res?.data?.pagination || {
            total: 0,
            page: activePage,
            totalPages: 1,
            hasNextPage: false,
            hasPrevPage: false,
          }
        )
      } catch (err) {
        if (err.name !== 'AbortError') {
          setError(err.message || 'Failed to load jobs.')
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    loadJobs()
    return () => controller.abort()
  }, [activeSearch, activeLocation, activeType, activePage, reloadKey])

  const updateFilters = (updates) => {
    const next = new URLSearchParams(searchParams)
    Object.entries(updates).forEach(([key, value]) => {
      if (value && String(value).trim() !== '') {
        next.set(key, String(value).trim())
      } else {
        next.delete(key)
      }
    })
    setSearchParams(next)
  }

  const handleSearchSubmit = (e) => {
    e.preventDefault()
    updateFilters({
      search: searchInput,
      location: locationInput,
      page: 1,
    })
  }

  const handleClearFilters = () => {
    setSearchInput('')
    setLocationInput('')
    setSearchParams({})
  }

  const hasFilters = Boolean(activeSearch || activeLocation || activeType)

  return (
    <div className="jobs-page">

      <section className="jobs-header">
        <h1>Find Your Dream Job</h1>
        <p>Explore the latest opportunities and build your career.</p>

        <form className="jobs-search jobs-filter-bar" onSubmit={handleSearchSubmit}>
          <div className="jobs-filter-field">
            <Search size={19} />
            <input
              type="text"
              placeholder="Job title, company, or keyword..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>

          <div className="jobs-filter-field">
            <MapPin size={19} />
            <input
              type="text"
              placeholder="Location..."
              value={locationInput}
              onChange={(e) => setLocationInput(e.target.value)}
            />
          </div>

          <select
            aria-label="Filter by job type"
            className="jobs-type-select"
            value={activeType}
            onChange={(e) => updateFilters({ type: e.target.value, page: 1 })}
          >
            <option value="">All Job Types</option>
            {JOB_TYPES.map((jobType) => (
              <option key={jobType} value={jobType}>
                {jobType}
              </option>
            ))}
          </select>

          <button type="submit">
            Search Jobs
          </button>
        </form>
      </section>

      <section className="all-jobs">
        <div className="jobs-results-header">
          <h2>
            Available Jobs
            {!loading && !error && (
              <span className="jobs-count-badge">{pagination.total}</span>
            )}
          </h2>
          {hasFilters && (
            <button
              type="button"
              className="btn-secondary-inline"
              onClick={handleClearFilters}
            >
              Clear Filters
            </button>
          )}
        </div>

        {loading && (
          <div className="inline-status">Loading available jobs...</div>
        )}

        {!loading && error && (
          <div className="no-jobs">
            <h3>Could Not Load Jobs</h3>
            <p>{error}</p>
            <button type="button" onClick={() => setReloadKey((k) => k + 1)}>
              Retry
            </button>
          </div>
        )}

        {!loading && !error && jobs.length > 0 && (
          <>
            <div className="all-jobs-grid">
              {jobs.map((job) => (
                <div className="job-card" key={job._id}>
                  <CompanyLogo
                    company={job.company}
                    companyLogoKey={job.companyLogoKey}
                    variant="grid"
                  />

                  <h3>{job.title}</h3>
                  <p className="company-name">{job.company}</p>

                  <div className="jobs-location">
                    <MapPin size={16} />
                    {job.location}
                  </div>

                  <div className="job-info">
                    <span>{job.type}</span>
                    {job.featured && <span className="badge-featured">Featured</span>}
                  </div>

                  <h4>{job.salary} / month</h4>

                  <Link to={`/job/${job._id}`} className="apply-btn">
                    View Details
                  </Link>
                </div>
              ))}
            </div>

            {pagination.totalPages > 1 && (
              <div className="pagination-bar">
                <button
                  type="button"
                  className="pagination-btn"
                  disabled={!pagination.hasPrevPage}
                  onClick={() => updateFilters({ page: pagination.page - 1 })}
                >
                  <ChevronLeft size={17} /> Previous
                </button>
                <span className="pagination-info">
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <button
                  type="button"
                  className="pagination-btn"
                  disabled={!pagination.hasNextPage}
                  onClick={() => updateFilters({ page: pagination.page + 1 })}
                >
                  Next <ChevronRight size={17} />
                </button>
              </div>
            )}
          </>
        )}

        {!loading && !error && jobs.length === 0 && (
          <div className="no-jobs">
            <h3>No Jobs Found!</h3>
            <p>Sorry, no jobs match your search criteria. Try another keyword or filter.</p>
            <button type="button" onClick={handleClearFilters}>
              Clear Search
            </button>
          </div>
        )}
      </section>

    </div>
  )
}

export default Jobs
