import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Upload, ArrowLeft, Send } from 'lucide-react'
import { toast } from 'react-toastify'
import { fetchJobById } from '../api/jobs.api.js'
import { submitJobApplication } from '../api/applications.api.js'
import { useAuth } from '../context/useAuth.js'

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024
const ALLOWED_EXTENSIONS = ['.pdf', '.doc', '.docx']

function ApplyJob() {
  const { id } = useParams()
  const { user } = useAuth()

  const [job, setJob] = useState(null)
  const [jobLoading, setJobLoading] = useState(true)
  const [jobError, setJobError] = useState('')

  const [formData, setFormData] = useState(() => ({
    name: user?.name || '',
    email: user?.email || '',
    phone: user?.profile?.phone || '',
    coverLetter: '',
  }))

  const [resume, setResume] = useState(null)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  useEffect(() => {
    const controller = new AbortController()

    async function loadJob() {
      setJobLoading(true)
      setJobError('')
      try {
        const res = await fetchJobById(id, { signal: controller.signal })
        setJob(res?.data?.job || null)
      } catch (err) {
        if (err.name !== 'AbortError') {
          setJobError(err.message || 'Job not found')
        }
      } finally {
        if (!controller.signal.aborted) {
          setJobLoading(false)
        }
      }
    }

    loadJob()
    return () => controller.abort()
  }, [id])

  const handleChange = (e) => {
    setFormData((prev) => ({
      ...prev,
      [e.target.name]: e.target.value,
    }))
    if (error) setError('')
  }

  const handleFileChange = (e) => {
    const file = e.target.files?.[0] || null
    setError('')

    if (!file) {
      setResume(null)
      return
    }

    const lowerName = file.name.toLowerCase()
    const hasAllowedExt = ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext))
    if (!hasAllowedExt) {
      setResume(null)
      setError('Only PDF, DOC, and DOCX resume files are allowed.')
      e.target.value = ''
      return
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      setResume(null)
      setError('Resume file size cannot exceed 5 MB.')
      e.target.value = ''
      return
    }

    setResume(file)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')

    if (!resume) {
      setError('Please upload your resume (PDF, DOC, or DOCX).')
      return
    }

    const payload = new FormData()
    payload.append('name', formData.name.trim())
    payload.append('email', formData.email.trim())
    payload.append('phone', formData.phone.trim())
    payload.append('coverLetter', formData.coverLetter.trim())
    payload.append('resume', resume)

    setSubmitting(true)
    try {
      await submitJobApplication(id, payload)
      toast.success('Application submitted successfully!')
      setSubmitted(true)
    } catch (err) {
      const msg = err.message || 'Unable to submit your application.'
      setError(msg)
      toast.error(msg)
    } finally {
      setSubmitting(false)
    }
  }

  if (submitted) {
    return (
      <div className="apply-page">
        <div className="success-card">
          <h2>Application Submitted!</h2>
          <p>
            Your job application{job ? ` for ${job.title} at ${job.company}` : ''} has been submitted successfully.
          </p>
          <div className="status-actions">
            <Link to="/my-applications" className="apply-submit-btn">
              View My Applications
            </Link>
            <Link to="/jobs" className="btn-secondary">
              Explore More Jobs
            </Link>
          </div>
        </div>
      </div>
    )
  }

  if (jobLoading) {
    return (
      <div className="apply-page">
        <div className="apply-form-card">
          <p>Loading job application form...</p>
        </div>
      </div>
    )
  }

  if (jobError || !job) {
    return (
      <div className="apply-page">
        <Link to="/jobs" className="back-link">
          <ArrowLeft size={18} /> Back to Jobs
        </Link>
        <div className="apply-form-card">
          <h2>Job Unavailable</h2>
          <p>{jobError || 'This job listing is no longer available.'}</p>
        </div>
      </div>
    )
  }

  if (job.status !== 'open') {
    return (
      <div className="apply-page">
        <Link to={`/job/${id}`} className="back-link">
          <ArrowLeft size={18} /> Back to Job Details
        </Link>
        <div className="apply-form-card">
          <h2>Applications Closed</h2>
          <p>
            {job.title} at {job.company} is currently {job.status} and is not accepting new applications.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="apply-page">
      <Link to={`/job/${id}`} className="back-link">
        <ArrowLeft size={18} /> Back to Job Details
      </Link>

      <div className="apply-form-card">
        <div className="apply-heading">
          <h1>Apply for {job.title}</h1>
          <p>{job.company} — {job.location}</p>
        </div>

        {error && (
          <div className="form-alert form-alert-error" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <label htmlFor="apply-name">Full Name</label>
          <input
            id="apply-name"
            type="text"
            name="name"
            placeholder="Enter your full name"
            value={formData.name}
            onChange={handleChange}
            minLength={2}
            required
          />

          <label htmlFor="apply-email">Email Address</label>
          <input
            id="apply-email"
            type="email"
            name="email"
            placeholder="Enter your email"
            value={formData.email}
            onChange={handleChange}
            required
          />

          <label htmlFor="apply-phone">Phone Number</label>
          <input
            id="apply-phone"
            type="tel"
            name="phone"
            placeholder="Enter your phone number"
            value={formData.phone}
            onChange={handleChange}
            minLength={5}
            required
          />

          <label htmlFor="apply-resume">Upload Resume (PDF, DOC, DOCX — max 5 MB)</label>
          <div className="resume-upload">
            <Upload size={20} />
            <input
              id="apply-resume"
              type="file"
              accept=".pdf,.doc,.docx"
              onChange={handleFileChange}
              required
            />
          </div>
          {resume && <p className="resume-name">{resume.name}</p>}

          <label htmlFor="apply-cover">Cover Letter</label>
          <textarea
            id="apply-cover"
            name="coverLetter"
            rows="5"
            placeholder="Write a short cover letter (at least 10 characters)..."
            value={formData.coverLetter}
            onChange={handleChange}
            minLength={10}
            required
          />

          <button type="submit" className="apply-submit-btn" disabled={submitting}>
            <Send size={18} /> {submitting ? 'Submitting...' : 'Submit Application'}
          </button>
        </form>
      </div>
    </div>
  )
}

export default ApplyJob
