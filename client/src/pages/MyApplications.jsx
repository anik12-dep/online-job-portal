import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, ExternalLink, MapPin, ChevronLeft, ChevronRight } from 'lucide-react'
import {
  fetchMyApplications,
  getResumeDownloadUrl,
} from '../api/applications.api.js'

const STATUS_FILTERS = [
  { value: '', label: 'All Statuses' },
  { value: 'pending', label: 'Pending' },
  { value: 'reviewed', label: 'Reviewed' },
  { value: 'shortlisted', label: 'Shortlisted' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'hired', label: 'Hired' },
]

function MyApplications() {
  const [applications, setApplications] = useState([])
  const [statusFilter, setStatusFilter] = useState('')
  const [page, setPage] = useState(1)
  const [pagination, setPagination] = useState({
    total: 0,
    page: 1,
    totalPages: 1,
    hasNextPage: false,
    hasPrevPage: false,
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()

    async function loadApplications() {
      setLoading(true)
      setError('')
      try {
        const res = await fetchMyApplications(
          { page, limit: 6, status: statusFilter },
          { signal: controller.signal }
        )
        setApplications(res?.data?.applications || [])
        setPagination(
          res?.data?.pagination || {
            total: 0,
            page,
            totalPages: 1,
            hasNextPage: false,
            hasPrevPage: false,
          }
        )
      } catch (err) {
        if (err.name !== 'AbortError') {
          setError(err.message || 'Failed to load your applications.')
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    loadApplications()
    return () => controller.abort()
  }, [page, statusFilter])

  return (
    <div className="dashboard-page">
      <div className="dashboard-container">
        <div className="dashboard-header">
          <div>
            <h1>My Applications</h1>
            <p>Track the status of every job application you have submitted.</p>
          </div>

          <div className="dashboard-controls">
            <select
              aria-label="Filter applications by status"
              className="dashboard-select"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
              }}
            >
              {STATUS_FILTERS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <Link to="/jobs" className="apply-btn">
              Browse Jobs
            </Link>
          </div>
        </div>

        {loading && <div className="inline-status">Loading your applications...</div>}

        {!loading && error && (
          <div className="form-alert form-alert-error">{error}</div>
        )}

        {!loading && !error && applications.length === 0 && (
          <div className="no-jobs">
            <h3>No Applications Found</h3>
            <p>
              {statusFilter
                ? `You do not have any ${statusFilter} applications.`
                : 'You have not applied to any jobs yet.'}
            </p>
            <Link to="/jobs" className="apply-btn">
              Find Jobs
            </Link>
          </div>
        )}

        {!loading && !error && applications.length > 0 && (
          <>
            <div className="dashboard-list">
              {applications.map((app) => {
                const job = app.job
                const isArchived = job?.status === 'archived'

                return (
                  <div className="dashboard-card" key={app._id}>
                    <div className="dashboard-card-top">
                      <div>
                        <h3>{job?.title || 'Job Listing'}</h3>
                        <p className="company-name">
                          {job?.company || 'Company'}
                          {job?.location && (
                            <span className="dashboard-inline-meta">
                              {' '}
                              · <MapPin size={14} /> {job.location}
                            </span>
                          )}
                        </p>
                      </div>

                      <div className="dashboard-badges">
                        <span className={`status-pill status-${app.status}`}>
                          {app.status}
                        </span>
                        {job?.status && (
                          <span className={`status-pill status-${job.status}`}>
                            Job: {job.status}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="dashboard-meta-row">
                      {job?.type && <span>Type: {job.type}</span>}
                      {job?.salary && <span>Salary: {job.salary} / month</span>}
                      <span>
                        Applied: {new Date(app.createdAt).toLocaleDateString()}
                      </span>
                      {app.resume?.originalName && (
                        <span>Resume: {app.resume.originalName}</span>
                      )}
                    </div>

                    <div className="dashboard-card-actions">
                      {job?._id && !isArchived ? (
                        <Link to={`/job/${job._id}`} className="btn-secondary-inline">
                          <ExternalLink size={15} /> View Job
                        </Link>
                      ) : (
                        <span className="muted-note">
                          Job listing archived by employer
                        </span>
                      )}

                      <a
                        href={getResumeDownloadUrl(app._id)}
                        className="apply-btn btn-sm"
                      >
                        <Download size={15} /> Download Resume
                      </a>
                    </div>
                  </div>
                )
              })}
            </div>

            {pagination.totalPages > 1 && (
              <div className="pagination-bar">
                <button
                  type="button"
                  className="pagination-btn"
                  disabled={!pagination.hasPrevPage}
                  onClick={() => setPage((p) => p - 1)}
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
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next <ChevronRight size={17} />
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

export default MyApplications
