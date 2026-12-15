
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { MapPin, Search } from 'lucide-react'

const jobs = [
  {
    id: 1,
    title: 'Frontend Developer',
    company: 'Google',
    location: 'Dhaka, Bangladesh',
    type: 'Full Time',
    salary: '$800 - $1200',
    color: 'google'
  },
  {
    id: 2,
    title: 'UI/UX Designer',
    company: 'Microsoft',
    location: 'Remote',
    type: 'Remote',
    salary: '$700 - $1000',
    color: 'microsoft'
  },
  {
    id: 3,
    title: 'Web Developer',
    company: 'Amazon',
    location: 'Dhaka, Bangladesh',
    type: 'Full Time',
    salary: '$900 - $1300',
    color: 'amazon'
  },
  {
    id: 4,
    title: 'React Developer',
    company: 'Tech Solutions',
    location: 'Chittagong, Bangladesh',
    type: 'Part Time',
    salary: '$500 - $800',
    color: 'tech'
  }
]

function Jobs() {
  const [searchTerm, setSearchTerm] = useState('')

  const filteredJobs = jobs.filter((job) => {
    const search = searchTerm.toLowerCase()

    return (
      job.title.toLowerCase().includes(search) ||
      job.company.toLowerCase().includes(search) ||
      job.location.toLowerCase().includes(search) ||
      job.type.toLowerCase().includes(search)
    )
  })

  return (
    <div className="jobs-page">

      <section className="jobs-header">
        <h1>Find Your Dream Job</h1>
        <p>Explore the latest opportunities and build your career.</p>

        <div className="jobs-search">
          <Search size={20} />
          <input
            type="text"
            placeholder="Search job title, company or location..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
          <button type="button">
            Search Jobs
          </button>
        </div>
      </section>

      <section className="all-jobs">
        <h2>Available Jobs</h2>

        {filteredJobs.length > 0 ? (
          <div className="all-jobs-grid">
            {filteredJobs.map((job) => (
              <div className="job-card" key={job.id}>
                <div className={`jobs-company-logo ${job.color}`}>
                  <strong>{job.company}</strong>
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

                <Link to={`/job/${job.id}`} className="apply-btn">
                  View Details
                </Link>
              </div>
            ))}
          </div>
        ) : (
          <div className="no-jobs">
            <h3>No Jobs Found!</h3>
            <p>Sorry, no jobs match your search. Try another keyword.</p>
            <button onClick={() => setSearchTerm('')}>
              Clear Search
            </button>
          </div>
        )}
      </section>

    </div>
  )
}

export default Jobs
