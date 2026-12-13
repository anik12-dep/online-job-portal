
import { Link } from 'react-router-dom'
import { MapPin, BriefcaseBusiness } from 'lucide-react'

const jobs = [
  {
    id: 1,
    title: 'Frontend Developer',
    company: 'Google',
    location: 'Dhaka, Bangladesh',
    type: 'Full Time',
    salary: '$800 - $1200',
    logo: 'G',
    color: 'google'
  },
  {
    id: 2,
    title: 'UI/UX Designer',
    company: 'Microsoft',
    location: 'Remote',
    type: 'Remote',
    salary: '$700 - $1000',
    logo: 'M',
    color: 'microsoft'
  },
  {
    id: 3,
    title: 'Web Developer',
    company: 'Amazon',
    location: 'Dhaka, Bangladesh',
    type: 'Full Time',
    salary: '$900 - $1300',
    logo: 'A',
    color: 'amazon'
  },
  {
    id: 4,
    title: 'React Developer',
    company: 'Tech Solutions',
    location: 'Chittagong, Bangladesh',
    type: 'Part Time',
    salary: '$500 - $800',
    logo: 'T',
    color: 'tech'
  }
]

function Jobs() {
  return (
    <div className="jobs-page">

      <section className="jobs-header">
        <h1>Find Your Dream Job</h1>
        <p>Explore the latest opportunities and build your career.</p>

        <div className="jobs-search">
          <input type="text" placeholder="Search job title..." />
          <button>Search Jobs</button>
        </div>
      </section>

      <section className="all-jobs">
        <h2>Available Jobs</h2>

        <div className="all-jobs-grid">
          {jobs.map((job) => (
            <div className="job-card" key={job.id}>
              <div className={`jobs-company-logo ${job.color}`}>
                {job.company === 'Google' && <strong>Google</strong>}
                {job.company === 'Microsoft' && <strong>Microsoft</strong>}
                {job.company === 'Amazon' && <strong>amazon</strong>}
                {job.company === 'Tech Solutions' && <strong>Tech Solutions</strong>}
                </div>

              <h3>{job.title}</h3>
              <p className="company-name">{job.company}</p>

              <div className="jobs-location">
                <MapPin size={16} />
                {job.location}
              </div>

              <div className="job-info">
                <span>{job.type}</span>
              </div>

              <h4>{job.salary} / month</h4>

              <Link
                to={`/job/${job.id}`}
                className="apply-btn"
              >
                View Details
              </Link>
            </div>
          ))}
        </div>
      </section>

    </div>
  )
}

export default Jobs

