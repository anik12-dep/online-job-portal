
import { Link, useParams } from 'react-router-dom'
import { MapPin, BriefcaseBusiness, ArrowLeft } from 'lucide-react'

const jobs = [
  {
    id: 1,
    title: 'Frontend Developer',
    company: 'Google',
    location: 'Dhaka, Bangladesh',
    type: 'Full Time',
    salary: '$800 - $1200',
    description: 'We are looking for a creative Frontend Developer to build user-friendly and responsive web applications.',
    requirements: ['Knowledge of HTML, CSS and JavaScript', 'Basic React.js knowledge', 'Good problem-solving skills'],
  },
  {
    id: 2,
    title: 'UI/UX Designer',
    company: 'Microsoft',
    location: 'Remote',
    type: 'Remote',
    salary: '$700 - $1000',
    description: 'Create clean, attractive and user-friendly designs for modern digital products.',
    requirements: ['Knowledge of UI/UX principles', 'Figma knowledge', 'Creative thinking'],
  },
  {
    id: 3,
    title: 'Web Developer',
    company: 'Amazon',
    location: 'Dhaka, Bangladesh',
    type: 'Full Time',
    salary: '$900 - $1300',
    description: 'Develop and maintain responsive websites and improve the user experience.',
    requirements: ['HTML, CSS and JavaScript', 'React basics', 'Teamwork skills'],
  },
  {
    id: 4,
    title: 'React Developer',
    company: 'Tech Solutions',
    location: 'Chittagong, Bangladesh',
    type: 'Part Time',
    salary: '$500 - $800',
    description: 'Build reusable React components and help develop modern web applications.',
    requirements: ['React.js fundamentals', 'JavaScript knowledge', 'Basic Git knowledge'],
  },
]

function JobDetails() {
  const { id } = useParams()
  const job = jobs.find((item) => item.id === Number(id))

  if (!job) {
    return (
      <div className="details-page">
        <h2>Job Not Found</h2>
        <Link to="/jobs">Back to Jobs</Link>
      </div>
    )
  }

  return (
    <div className="details-page">
      <Link to="/jobs" className="back-link">
        <ArrowLeft size={18} /> Back to Jobs
      </Link>

      <div className="details-card">
        <div className={`details-logo ${job.company.toLowerCase()}`}>
         {job.company === 'Google' && <strong>Google</strong>}
         {job.company === 'Microsoft' && <strong>Microsoft</strong>}
         {job.company === 'Amazon' && <strong>amazon</strong>}
         {job.company === 'Tech Solutions' && <strong>Tech Solutions</strong>}
        </div>
        <h1>{job.title}</h1>
        <h3>{job.company}</h3>

        <div className="details-meta">
          <span><MapPin size={17} /> {job.location}</span>
          <span><BriefcaseBusiness size={17} /> {job.type}</span>
        </div>

        <h2>{job.salary} / month</h2>

        <hr />

        <h3>Job Description</h3>
        <p>{job.description}</p>

        <h3>Requirements</h3>
        <ul>
          {job.requirements.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>

        <Link to={`/apply/${job.id}`} className="apply-btn">
         Apply Now
         </Link>
      </div>
    </div>
  )
}

export default JobDetails

