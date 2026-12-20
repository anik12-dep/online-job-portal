import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { MapPin, BriefcaseBusiness, ArrowLeft } from 'lucide-react'
import { fetchJobById } from '../api/jobs.api.js'
import { useAuth } from '../context/useAuth.js'
import CompanyLogo from '../components/CompanyLogo.jsx'

function JobDetails() {
  const { id } = useParams()
  const { user } = useAuth()

  const [job, setJob] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()

    async function loadJob() {
      setLoading(true)
      setError('')
      try {
        const res = await fetchJobById(id, { signal: controller.signal })
        setJob(res?.data?.job || null)
      } catch (err) {
        if (err.name !== 'AbortError') {
          setError(err.message || 'Job not found')
          setJob(null)
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    loadJob()
    return () => controller.abort()
  }, [id])

  if (loading) {
    return (
      <div className="details-page">
        <div className="details-card">
          <p>Loading job details...</p>
        </div>
      </div>
    )
  }

  if (error || !job) {
    return (
      <div className="details-page">
        <Link to="/jobs" className="back-link">
          <ArrowLeft size={18} /> Back to Jobs
        </Link>
        <div className="details-card">
          <h2>Job Not Found</h2>
          <p>{error || 'The requested job listing could not be found.'}</p>
        </div>
      </div>
    )
  }

  const isClosed = job.status !== 'open'
  const isEmployerOrAdmin = user?.role === 'employer' || user?.role === 'admin'

  return (
    <div className="details-page">
      <Link to="/jobs" className="back-link">
        <ArrowLeft size={18} /> Back to Jobs
      </Link>

      <div className="details-card">
        <CompanyLogo
          company={job.company}
          companyLogoKey={job.companyLogoKey}
          variant="details"
        />
        <h1>{job.title}</h1>
        <h3>{job.company}</h3>

        <div className="details-meta">
          <span><MapPin size={17} /> {job.location}</span>
          <span><BriefcaseBusiness size={17} /> {job.type}</span>
          <span className={`status-pill status-${job.status}`}>
            {job.status === 'open' ? 'Open' : 'Closed'}
          </span>
        </div>

        <h2>{job.salary} / month</h2>

        <hr />

        <h3>Job Description</h3>
        <p>{job.description}</p>

        {Array.isArray(job.requirements) && job.requirements.length > 0 && (
          <>
            <h3>Requirements</h3>
            <ul>
              {job.requirements.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          </>
        )}

        <div className="details-actions">
          {isClosed ? (
            <div className="form-alert form-alert-warn">
              This position is closed and is no longer accepting applications.
            </div>
          ) : isEmployerOrAdmin ? (
            <div className="form-alert form-alert-info">
              Only Job Seeker accounts can submit applications.
            </div>
          ) : (
            <Link to={`/apply/${job._id}`} className="apply-btn">
              Apply Now
            </Link>
          )}
        </div>
      </div>
    </div>
  )
}

export default JobDetails
