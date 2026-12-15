
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Upload, ArrowLeft, Send } from 'lucide-react'

function ApplyJob() {
  const { id } = useParams()

  const [formData, setFormData] = useState({
    name: '',
    email: '',
    phone: '',
    coverLetter: '',
  })

  const [resume, setResume] = useState(null)
  const [submitted, setSubmitted] = useState(false)

  const handleChange = (e) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    })
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    setSubmitted(true)
  }

  if (submitted) {
    return (
      <div className="apply-page">
        <div className="success-card">
          <h2>Application Submitted!</h2>
          <p>Your job application has been submitted successfully.</p>
          <Link to="/jobs" className="apply-submit-btn">
            Explore More Jobs
          </Link>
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
          <h1>Apply for This Job</h1>
          <p>Fill in your information to submit your application.</p>
        </div>

        <form onSubmit={handleSubmit}>
          <label>Full Name</label>
          <input
            type="text"
            name="name"
            placeholder="Enter your full name"
            value={formData.name}
            onChange={handleChange}
            required
          />

          <label>Email Address</label>
          <input
            type="email"
            name="email"
            placeholder="Enter your email"
            value={formData.email}
            onChange={handleChange}
            required
          />

          <label>Phone Number</label>
          <input
            type="tel"
            name="phone"
            placeholder="Enter your phone number"
            value={formData.phone}
            onChange={handleChange}
            required
          />

          <label>Upload Resume</label>
          <div className="resume-upload">
            <Upload size={20} />
            <input
              type="file"
              accept=".pdf,.doc,.docx"
              onChange={(e) => setResume(e.target.files[0])}
              required
            />
          </div>
          {resume && <p className="resume-name">{resume.name}</p>}

          <label>Cover Letter</label>
          <textarea
            name="coverLetter"
            rows="5"
            placeholder="Write a short cover letter..."
            value={formData.coverLetter}
            onChange={handleChange}
            required
          />

          <button type="submit" className="apply-submit-btn">
            <Send size={18} /> Submit Application
          </button>
        </form>
      </div>
    </div>
  )
}

export default ApplyJob

