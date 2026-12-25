import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { MemoryRouter, Route, Routes, Link, useNavigate } from 'react-router-dom'
import Jobs from './Jobs.jsx'
import EmployerDashboard from './EmployerDashboard.jsx'
import Login from './Login.jsx'
import Register from './Register.jsx'
import * as jobsApi from '../api/jobs.api.js'
import * as applicationsApi from '../api/applications.api.js'

const mockAuthState = {
  user: null,
  isAuthenticated: false,
  isLoading: false,
  login: vi.fn(),
  register: vi.fn(),
}

vi.mock('../context/useAuth.js', () => ({
  useAuth: () => mockAuthState,
}))

vi.mock('../api/jobs.api.js', () => ({
  fetchJobs: vi.fn(),
  fetchEmployerJobs: vi.fn(),
  createJob: vi.fn(),
  updateJob: vi.fn(),
  archiveJob: vi.fn(),
}))

vi.mock('../api/applications.api.js', () => ({
  fetchJobApplications: vi.fn(),
  updateApplicationStatus: vi.fn(),
  getResumeDownloadUrl: (id) => `/api/applications/${id}/resume`,
}))

function JobsTestHarness() {
  const navigate = useNavigate()
  return (
    <>
      <nav>
        <Link to="/jobs">All Jobs</Link>
        <Link to="/jobs?search=node&location=Remote">Node Remote</Link>
        <button type="button" onClick={() => navigate(-1)}>
          Go Back
        </button>
        <button type="button" onClick={() => navigate(1)}>
          Go Forward
        </button>
      </nav>
      <Jobs />
    </>
  )
}

describe('Phase 5.2.6 Audit Fixes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthState.user = null
    mockAuthState.isAuthenticated = false
    mockAuthState.isLoading = false
  })

  afterEach(() => {
    cleanup()
  })

  it('Jobs.jsx syncs searchInput and locationInput on URL changes and browser Back/Forward navigation', async () => {
    jobsApi.fetchJobs.mockResolvedValue({
      data: {
        jobs: [],
        pagination: { total: 0, page: 1, totalPages: 1, hasNextPage: false, hasPrevPage: false },
      },
    })

    render(
      <MemoryRouter initialEntries={['/jobs?search=react&location=Dhaka']}>
        <Routes>
          <Route path="/jobs" element={<JobsTestHarness />} />
        </Routes>
      </MemoryRouter>
    )

    const keywordInput = await screen.findByPlaceholderText(/Job title, company, or keyword/i)
    const locationInput = screen.getByPlaceholderText(/Location/i)

    expect(keywordInput.value).toBe('react')
    expect(locationInput.value).toBe('Dhaka')

    // Click Navbar link to /jobs?search=node&location=Remote
    fireEvent.click(screen.getByRole('link', { name: 'Node Remote' }))
    await waitFor(() => {
      expect(keywordInput.value).toBe('node')
      expect(locationInput.value).toBe('Remote')
    })

    // Click Navbar link to /jobs (no filters)
    fireEvent.click(screen.getByRole('link', { name: 'All Jobs' }))
    await waitFor(() => {
      expect(keywordInput.value).toBe('')
      expect(locationInput.value).toBe('')
    })

    // Browser Back restores /jobs?search=node&location=Remote inputs and triggers API query
    fireEvent.click(screen.getByRole('button', { name: 'Go Back' }))
    await waitFor(() => {
      expect(keywordInput.value).toBe('node')
      expect(locationInput.value).toBe('Remote')
    })

    // Browser Forward restores /jobs cleared inputs
    fireEvent.click(screen.getByRole('button', { name: 'Go Forward' }))
    await waitFor(() => {
      expect(keywordInput.value).toBe('')
      expect(locationInput.value).toBe('')
    })
  })

  it('EmployerDashboard.jsx paginates job applicants when total exceeds 50 while preserving status updates and resume download links', async () => {
    mockAuthState.user = { _id: 'emp-1', name: 'Emp', role: 'employer', profile: { companyName: 'Acme' } }
    mockAuthState.isAuthenticated = true

    jobsApi.fetchEmployerJobs.mockResolvedValue({
      data: {
        jobs: [
          {
            _id: 'job-1',
            title: 'Platform Engineer',
            company: 'Acme',
            location: 'Remote',
            type: 'Full Time',
            salary: '$5000',
            status: 'open',
            createdAt: new Date().toISOString(),
          },
        ],
        pagination: { total: 1, page: 1, totalPages: 1, hasNextPage: false, hasPrevPage: false },
      },
    })

    applicationsApi.fetchJobApplications
      .mockResolvedValueOnce({
        data: {
          applications: [
            {
              _id: 'app-1',
              name: 'Candidate Page 1',
              email: 'c1@test.dev',
              phone: '555-0001',
              coverLetter: 'First page candidate cover letter.',
              status: 'pending',
              createdAt: new Date().toISOString(),
              resume: { originalName: 'cv1.pdf' },
            },
          ],
          pagination: { total: 65, page: 1, limit: 50, totalPages: 2, hasNextPage: true, hasPrevPage: false },
        },
      })
      .mockResolvedValueOnce({
        data: {
          applications: [
            {
              _id: 'app-51',
              name: 'Candidate Page 2',
              email: 'c51@test.dev',
              phone: '555-0051',
              coverLetter: 'Second page candidate cover letter.',
              status: 'pending',
              createdAt: new Date().toISOString(),
              resume: { originalName: 'cv51.pdf' },
            },
          ],
          pagination: { total: 65, page: 2, limit: 50, totalPages: 2, hasNextPage: false, hasPrevPage: true },
        },
      })

    applicationsApi.updateApplicationStatus.mockResolvedValue({ success: true })

    render(
      <MemoryRouter>
        <EmployerDashboard />
      </MemoryRouter>
    )

    const viewBtn = await screen.findByRole('button', { name: /View Applicants/i })
    fireEvent.click(viewBtn)

    expect(await screen.findByText('Candidate Page 1')).toBeTruthy()
    expect(screen.getByText(/Page 1 of 2/i)).toBeTruthy()
    expect(applicationsApi.fetchJobApplications).toHaveBeenCalledWith('job-1', { page: 1, limit: 50 })

    const paginationBar = screen.getByLabelText('Applicants pagination')
    const nextBtn = paginationBar.querySelector('button:last-child')
    fireEvent.click(nextBtn)

    expect(await screen.findByText('Candidate Page 2')).toBeTruthy()
    expect(screen.getByText(/Page 2 of 2/i)).toBeTruthy()
    expect(applicationsApi.fetchJobApplications).toHaveBeenCalledWith('job-1', { page: 2, limit: 50 })

    const downloadLink = screen.getByRole('link', { name: /Download Resume \(cv51\.pdf\)/i })
    expect(downloadLink.getAttribute('href')).toBe('/api/applications/app-51/resume')

    const statusSelect = screen.getByLabelText(/Application status/i)
    fireEvent.change(statusSelect, { target: { value: 'shortlisted' } })
    await waitFor(() => {
      expect(applicationsApi.updateApplicationStatus).toHaveBeenCalledWith('app-51', 'shortlisted')
    })
  })

  it('Login.jsx and Register.jsx redirect authenticated users by role and preserve post-login redirect', async () => {
    // 1. Authenticated job seeker visiting /login goes to /my-applications
    mockAuthState.user = { _id: 's-1', role: 'job_seeker', name: 'Seeker' }
    mockAuthState.isAuthenticated = true

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/my-applications" element={<div>Seeker Dashboard Target</div>} />
          <Route path="/employer/dashboard" element={<div>Employer Dashboard Target</div>} />
        </Routes>
      </MemoryRouter>
    )
    expect(await screen.findByText('Seeker Dashboard Target')).toBeTruthy()
    cleanup()

    // 2. Authenticated employer visiting /register goes to /employer/dashboard
    mockAuthState.user = { _id: 'e-1', role: 'employer', name: 'Employer' }
    mockAuthState.isAuthenticated = true

    render(
      <MemoryRouter initialEntries={['/register']}>
        <Routes>
          <Route path="/register" element={<Register />} />
          <Route path="/my-applications" element={<div>Seeker Dashboard Target</div>} />
          <Route path="/employer/dashboard" element={<div>Employer Dashboard Target</div>} />
        </Routes>
      </MemoryRouter>
    )
    expect(await screen.findByText('Employer Dashboard Target')).toBeTruthy()
    cleanup()

    // 3. Unauthenticated user logging in preserves state.from redirect (or /jobs default)
    mockAuthState.user = null
    mockAuthState.isAuthenticated = false
    mockAuthState.login.mockImplementation(async () => {
      const loggedUser = { _id: 's-2', role: 'job_seeker', name: 'Fresh User' }
      mockAuthState.user = loggedUser
      mockAuthState.isAuthenticated = true
      return loggedUser
    })

    render(
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: '/apply/job-99' } }]}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/apply/job-99" element={<div>Saved Apply Target</div>} />
          <Route path="/jobs" element={<div>Jobs Landing</div>} />
        </Routes>
      </MemoryRouter>
    )

    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'fresh@test.dev' },
    })
    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: 'Password123!' },
    })
    fireEvent.submit(screen.getByRole('button', { name: /Login/i }).closest('form'))

    expect(await screen.findByText('Saved Apply Target')).toBeTruthy()
  })
})
