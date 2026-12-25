import { useCallback, useEffect, useState } from 'react'
import {
  Archive,
  BriefcaseBusiness,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Plus,
  Users,
  X,
} from 'lucide-react'
import { toast } from 'react-toastify'
import {
  archiveJob,
  createJob,
  fetchEmployerJobs,
  updateJob,
} from '../api/jobs.api.js'
import {
  fetchJobApplications,
  getResumeDownloadUrl,
  updateApplicationStatus,
} from '../api/applications.api.js'
import { useAuth } from '../context/useAuth.js'

const JOB_TYPES = ['Full Time', 'Part Time', 'Remote', 'Contract', 'Internship']
const APPLICATION_STATUSES = ['pending', 'reviewed', 'shortlisted', 'rejected', 'hired']

function createInitialForm(user) {
  return {
    title: '',
    company: user?.profile?.companyName || '',
    location: '',
    type: 'Full Time',
    salary: '',
    description: '',
    requirementsText: '',
  }
}

function EmployerDashboard() {
  const { user } = useAuth()

  const [jobs, setJobs] = useState([])
  const [statusFilter, setStatusFilter] = useState('')
  const [page, setPage] = useState(1)
  const [pagination, setPagination] = useState({
    total: 0,
    page: 1,
    totalPages: 1,
    hasNextPage: false,
    hasPrevPage: false,
  })
  const [loadingJobs, setLoadingJobs] = useState(true)
  const [jobsError, setJobsError] = useState('')

  const [showForm, setShowForm] = useState(false)
  const [editingJobId, setEditingJobId] = useState(null)
  const [formData, setFormData] = useState(() => createInitialForm(user))
  const [savingJob, setSavingJob] = useState(false)
  const [formError, setFormError] = useState('')

  const [selectedJob, setSelectedJob] = useState(null)
  const [applicants, setApplicants] = useState([])
  const [applicantsPagination, setApplicantsPagination] = useState({
    total: 0,
    page: 1,
    limit: 50,
    totalPages: 1,
    hasNextPage: false,
    hasPrevPage: false,
  })
  const [loadingApplicants, setLoadingApplicants] = useState(false)
  const [applicantsError, setApplicantsError] = useState('')

  const [reloadKey, setReloadKey] = useState(0)

  const refreshJobs = useCallback(() => {
    setReloadKey((k) => k + 1)
  }, [])

  useEffect(() => {
    const controller = new AbortController()

    fetchEmployerJobs(
      {
        page,
        limit: 6,
        status: statusFilter,
      },
      { signal: controller.signal }
    )
      .then((res) => {
        setJobs(res?.data?.jobs || [])
        setPagination(
          res?.data?.pagination || {
            total: 0,
            page,
            totalPages: 1,
            hasNextPage: false,
            hasPrevPage: false,
          }
        )
        setJobsError('')
      })
      .catch((err) => {
        if (err.name !== 'AbortError') {
          setJobsError(err.message || 'Failed to load your jobs.')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingJobs(false)
        }
      })

    return () => controller.abort()
  }, [page, statusFilter, reloadKey])

  const loadApplicants = async (job, targetPage = 1) => {
    setSelectedJob(job)
    setLoadingApplicants(true)
    setApplicantsError('')
    try {
      const res = await fetchJobApplications(job._id, {
        page: targetPage,
        limit: 50,
      })
      setApplicants(res?.data?.applications || [])
      setApplicantsPagination(
        res?.data?.pagination || {
          total: 0,
          page: targetPage,
          limit: 50,
          totalPages: 1,
          hasNextPage: false,
          hasPrevPage: false,
        }
      )
    } catch (err) {
      setApplicantsError(err.message || 'Failed to load applicants.')
    } finally {
      setLoadingApplicants(false)
    }
  }

  const openCreateForm = () => {
    setEditingJobId(null)
    setFormData(createInitialForm(user))
    setFormError('')
    setShowForm(true)
  }

  const openEditForm = (job) => {
    setEditingJobId(job._id)
    setFormData({
      title: job.title,
      company: job.company,
      location: job.location,
      type: job.type,
      salary: job.salary,
      description: job.description,
      requirementsText: (job.requirements || []).join('\n'),
    })
    setFormError('')
    setShowForm(true)
  }

  const handleFormSubmit = async (e) => {
    e.preventDefault()
    setFormError('')
    setSavingJob(true)

    const requirements = formData.requirementsText
      .split(/\n|,/)
      .map((item) => item.trim())
      .filter(Boolean)

    const payload = {
      title: formData.title.trim(),
      company: formData.company.trim(),
      location: formData.location.trim(),
      type: formData.type,
      salary: formData.salary.trim(),
      description: formData.description.trim(),
      requirements,
    }

    try {
      if (editingJobId) {
        await updateJob(editingJobId, payload)
        toast.success('Job updated successfully!')
      } else {
        await createJob(payload)
        toast.success('Job posted successfully!')
      }
      setShowForm(false)
      setEditingJobId(null)
      refreshJobs()
    } catch (err) {
      setFormError(err.message || 'Failed to save job.')
    } finally {
      setSavingJob(false)
    }
  }

  const handleToggleOpenClose = async (job) => {
    const nextStatus = job.status === 'open' ? 'closed' : 'open'
    try {
      await updateJob(job._id, { status: nextStatus })
      toast.success(`Job marked as ${nextStatus}.`)
      refreshJobs()
      if (selectedJob?._id === job._id) {
        setSelectedJob((prev) => (prev ? { ...prev, status: nextStatus } : null))
      }
    } catch (err) {
      toast.error(err.message || 'Could not update job status.')
    }
  }

  const handleArchiveJob = async (job) => {
    try {
      const res = await archiveJob(job._id)
      const preserved = res?.data?.preservedApplicationsCount ?? 0
      toast.success(
        `Job archived. ${preserved} existing application(s) preserved.`
      )
      refreshJobs()
      if (selectedJob?._id === job._id) {
        setSelectedJob((prev) => (prev ? { ...prev, status: 'archived' } : null))
      }
    } catch (err) {
      toast.error(err.message || 'Could not archive job.')
    }
  }

  const handleApplicationStatusChange = async (applicationId, newStatus) => {
    try {
      await updateApplicationStatus(applicationId, newStatus)
      setApplicants((prev) =>
        prev.map((app) =>
          app._id === applicationId ? { ...app, status: newStatus } : app
        )
      )
      toast.success(`Application status updated to ${newStatus}.`)
    } catch (err) {
      toast.error(err.message || 'Failed to update application status.')
    }
  }

  return (
    <div className="dashboard-page">
      <div className="dashboard-container">
        <div className="dashboard-header">
          <div>
            <h1>Employer Dashboard</h1>
            <p>Post jobs, manage listings, and review candidate applications.</p>
          </div>

          <div className="dashboard-controls">
            <select
              aria-label="Filter employer jobs by status"
              className="dashboard-select"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
              }}
            >
              <option value="">All Job Statuses</option>
              <option value="open">Open</option>
              <option value="closed">Closed</option>
              <option value="archived">Archived</option>
            </select>

            <button type="button" className="apply-btn" onClick={openCreateForm}>
              <Plus size={17} /> Post New Job
            </button>
          </div>
        </div>

        {showForm && (
          <div className="apply-form-card dashboard-form-card">
            <div className="dashboard-form-header">
              <h2>{editingJobId ? 'Edit Job Posting' : 'Create Job Posting'}</h2>
              <button
                type="button"
                className="btn-icon"
                aria-label="Close job form"
                onClick={() => setShowForm(false)}
              >
                <X size={20} />
              </button>
            </div>

            {formError && (
              <div className="form-alert form-alert-error">{formError}</div>
            )}

            <form onSubmit={handleFormSubmit}>
              <label htmlFor="job-title">Job Title</label>
              <input
                id="job-title"
                type="text"
                value={formData.title}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, title: e.target.value }))
                }
                placeholder="e.g., Frontend Developer"
                minLength={2}
                required
              />

              <label htmlFor="job-company">Company Name</label>
              <input
                id="job-company"
                type="text"
                value={formData.company}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, company: e.target.value }))
                }
                placeholder="e.g., Tech Solutions"
                minLength={2}
                required
              />

              <label htmlFor="job-location">Location</label>
              <input
                id="job-location"
                type="text"
                value={formData.location}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, location: e.target.value }))
                }
                placeholder="e.g., Dhaka, Bangladesh or Remote"
                minLength={2}
                required
              />

              <div className="dashboard-form-row">
                <div>
                  <label htmlFor="job-type">Job Type</label>
                  <select
                    id="job-type"
                    className="dashboard-input-select"
                    value={formData.type}
                    onChange={(e) =>
                      setFormData((p) => ({ ...p, type: e.target.value }))
                    }
                  >
                    {JOB_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="job-salary">Salary Range</label>
                  <input
                    id="job-salary"
                    type="text"
                    value={formData.salary}
                    onChange={(e) =>
                      setFormData((p) => ({ ...p, salary: e.target.value }))
                    }
                    placeholder="e.g., $800 - $1200"
                    required
                  />
                </div>
              </div>

              <label htmlFor="job-description">Description</label>
              <textarea
                id="job-description"
                rows="4"
                value={formData.description}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, description: e.target.value }))
                }
                placeholder="Describe responsibilities and team details..."
                minLength={10}
                required
              />

              <label htmlFor="job-requirements">
                Requirements (one per line or comma-separated)
              </label>
              <textarea
                id="job-requirements"
                rows="3"
                value={formData.requirementsText}
                onChange={(e) =>
                  setFormData((p) => ({ ...p, requirementsText: e.target.value }))
                }
                placeholder="React.js&#10;REST APIs&#10;Git"
              />

              <button
                type="submit"
                className="apply-submit-btn"
                disabled={savingJob}
              >
                {savingJob
                  ? 'Saving...'
                  : editingJobId
                  ? 'Update Job'
                  : 'Publish Job'}
              </button>
            </form>
          </div>
        )}

        {loadingJobs && <div className="inline-status">Loading your job postings...</div>}

        {!loadingJobs && jobsError && (
          <div className="form-alert form-alert-error">{jobsError}</div>
        )}

        {!loadingJobs && !jobsError && jobs.length === 0 && (
          <div className="no-jobs">
            <h3>No Job Postings Found</h3>
            <p>Create your first job listing to start receiving applications.</p>
            <button type="button" onClick={openCreateForm}>
              Post New Job
            </button>
          </div>
        )}

        {!loadingJobs && !jobsError && jobs.length > 0 && (
          <>
            <div className="dashboard-list">
              {jobs.map((job) => {
                const isArchived = job.status === 'archived'
                const isSelected = selectedJob?._id === job._id

                return (
                  <div
                    className={`dashboard-card ${isSelected ? 'dashboard-card-active' : ''}`}
                    key={job._id}
                  >
                    <div className="dashboard-card-top">
                      <div>
                        <h3>{job.title}</h3>
                        <p className="company-name">
                          {job.company} · {job.location}
                        </p>
                      </div>

                      <div className="dashboard-badges">
                        <span className={`status-pill status-${job.status}`}>
                          {job.status}
                        </span>
                        {job.featured && (
                          <span className="status-pill status-shortlisted">
                            Featured
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="dashboard-meta-row">
                      <span>
                        <BriefcaseBusiness size={14} /> {job.type}
                      </span>
                      <span>Salary: {job.salary} / month</span>
                      <span>
                        Posted: {new Date(job.createdAt).toLocaleDateString()}
                      </span>
                      {isArchived && job.archivedAt && (
                        <span>
                          Archived: {new Date(job.archivedAt).toLocaleDateString()}
                        </span>
                      )}
                    </div>

                    <div className="dashboard-card-actions">
                      <button
                        type="button"
                        className="apply-btn btn-sm"
                        onClick={() => loadApplicants(job)}
                      >
                        <Users size={15} /> View Applicants
                      </button>

                      {!isArchived && (
                        <>
                          <button
                            type="button"
                            className="btn-secondary-inline"
                            onClick={() => openEditForm(job)}
                          >
                            <Edit3 size={15} /> Edit
                          </button>

                          <button
                            type="button"
                            className="btn-secondary-inline"
                            onClick={() => handleToggleOpenClose(job)}
                          >
                            {job.status === 'open' ? 'Close Job' : 'Reopen Job'}
                          </button>

                          <button
                            type="button"
                            className="btn-danger-inline"
                            onClick={() => handleArchiveJob(job)}
                          >
                            <Archive size={15} /> Archive
                          </button>
                        </>
                      )}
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

        {selectedJob && (
          <section className="applicants-panel">
            <div className="dashboard-form-header">
              <div>
                <h2>Applicants for {selectedJob.title}</h2>
                <p className="company-name">
                  Status: {selectedJob.status}
                  {selectedJob.status === 'archived'
                    ? ' (Archived — application history preserved)'
                    : ''}
                </p>
              </div>
              <button
                type="button"
                className="btn-icon"
                aria-label="Close applicants panel"
                onClick={() => setSelectedJob(null)}
              >
                <X size={20} />
              </button>
            </div>

            {loadingApplicants && (
              <div className="inline-status">Loading applicants...</div>
            )}

            {!loadingApplicants && applicantsError && (
              <div className="form-alert form-alert-error">{applicantsError}</div>
            )}

            {!loadingApplicants && !applicantsError && applicants.length === 0 && (
              <div className="no-jobs">
                <h3>No Applications Yet</h3>
                <p>No candidates have applied to this position yet.</p>
              </div>
            )}

            {!loadingApplicants && !applicantsError && applicants.length > 0 && (
              <>
                <div className="dashboard-list">
                  {applicants.map((app) => (
                    <div className="dashboard-card" key={app._id}>
                      <div className="dashboard-card-top">
                        <div>
                          <h3>{app.name}</h3>
                          <p className="company-name">
                            {app.email} · {app.phone}
                          </p>
                        </div>

                        <div className="dashboard-badges">
                          <label
                            htmlFor={`app-status-${app._id}`}
                            className="sr-only"
                          >
                            Application status
                          </label>
                          <select
                            id={`app-status-${app._id}`}
                            className="dashboard-select"
                            value={app.status}
                            onChange={(e) =>
                              handleApplicationStatusChange(app._id, e.target.value)
                            }
                          >
                            {APPLICATION_STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <p className="applicant-cover-letter">{app.coverLetter}</p>

                      <div className="dashboard-card-actions">
                        <span className="muted-note">
                          Submitted: {new Date(app.createdAt).toLocaleDateString()}
                        </span>
                        <a
                          href={getResumeDownloadUrl(app._id)}
                          className="apply-btn btn-sm"
                        >
                          <Download size={15} /> Download Resume (
                          {app.resume?.originalName || 'resume'})
                        </a>
                      </div>
                    </div>
                  ))}
                </div>

                {applicantsPagination.totalPages > 1 && (
                  <div className="pagination-bar" aria-label="Applicants pagination">
                    <button
                      type="button"
                      className="pagination-btn"
                      disabled={!applicantsPagination.hasPrevPage}
                      onClick={() =>
                        loadApplicants(selectedJob, applicantsPagination.page - 1)
                      }
                    >
                      <ChevronLeft size={17} /> Previous
                    </button>
                    <span className="pagination-info">
                      Page {applicantsPagination.page} of{' '}
                      {applicantsPagination.totalPages}
                    </span>
                    <button
                      type="button"
                      className="pagination-btn"
                      disabled={!applicantsPagination.hasNextPage}
                      onClick={() =>
                        loadApplicants(selectedJob, applicantsPagination.page + 1)
                      }
                    >
                      Next <ChevronRight size={17} />
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        )}
      </div>
    </div>
  )
}

export default EmployerDashboard
