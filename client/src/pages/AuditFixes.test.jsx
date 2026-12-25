import { useState } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { MemoryRouter, Route, Routes, Link, useNavigate } from 'react-router-dom'
import { toast } from 'react-toastify'
import { AuthContext } from '../context/AuthContext.js'
import { AuthProvider } from '../context/AuthProvider.jsx'
import Navbar from '../components/Navbar.jsx'
import ProtectedRoute from '../components/ProtectedRoute.jsx'
import Jobs from './Jobs.jsx'
import EmployerDashboard from './EmployerDashboard.jsx'
import Login from './Login.jsx'
import Register from './Register.jsx'
import { isRedirectAllowedForRole, resolvePostAuthRedirect } from '../utils/authRedirect.js'
import * as authApi from '../api/auth.api.js'
import * as jobsApi from '../api/jobs.api.js'
import * as applicationsApi from '../api/applications.api.js'

const mockAuthState = {
  user: null,
  isAuthenticated: false,
  isLoading: false,
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
}

vi.mock('../context/useAuth.js', async () => {
  const { useContext } = await import('react')
  const { AuthContext: Ctx } = await import('../context/AuthContext.js')
  return {
    useAuth: () => useContext(Ctx) || mockAuthState,
  }
})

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

vi.mock('../api/auth.api.js', () => ({
  fetchCurrentUser: vi.fn(),
  loginUser: vi.fn(),
  registerUser: vi.fn(),
  logoutUser: vi.fn(),
}))

vi.mock('react-toastify', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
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

  it('Phase 5.2.8: Job Seeker registration navigates to /jobs without /my-applications override', async () => {
    function StatefulRegisterApp() {
      const [user, setUser] = useState(null)
      const authValue = {
        user,
        isAuthenticated: Boolean(user),
        isLoading: false,
        login: vi.fn(),
        logout: vi.fn(),
        register: async () => {
          const created = { _id: 's-reg', role: 'job_seeker', name: 'New Seeker' }
          setUser(created)
          return created
        },
      }
      return (
        <AuthContext.Provider value={authValue}>
          <MemoryRouter initialEntries={['/register']}>
            <Routes>
              <Route path="/register" element={<Register />} />
              <Route path="/jobs" element={<div>Jobs Catalog Landing</div>} />
              <Route path="/my-applications" element={<div>Wrong My Applications Landing</div>} />
            </Routes>
          </MemoryRouter>
        </AuthContext.Provider>
      )
    }

    render(<StatefulRegisterApp />)

    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'New Seeker' } })
    fireEvent.change(screen.getByLabelText(/Email Address/i), { target: { value: 'new@test.dev' } })
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'Password123!' } })
    fireEvent.change(screen.getByLabelText(/Confirm Password/i), { target: { value: 'Password123!' } })
    fireEvent.submit(screen.getByRole('button', { name: /Create Account/i }).closest('form'))

    expect(await screen.findByText('Jobs Catalog Landing')).toBeTruthy()
  })

  it('Phase 5.2.8: logging out from protected /my-applications clears redirect trap and ignores incompatible role targets', async () => {
    function StatefulLogoutSwitchApp() {
      const [user, setUser] = useState({
        _id: 's-1',
        role: 'job_seeker',
        name: 'Seeker User',
        email: 'seeker@test.dev',
      })
      const authValue = {
        user,
        isAuthenticated: Boolean(user),
        isLoading: false,
        register: vi.fn(),
        logout: async () => {
          setUser(null)
        },
        login: async () => {
          const employer = {
            _id: 'e-1',
            role: 'employer',
            name: 'Employer User',
            email: 'employer@test.dev',
          }
          setUser(employer)
          return employer
        },
      }

      return (
        <AuthContext.Provider value={authValue}>
          <MemoryRouter initialEntries={['/my-applications']}>
            <Navbar />
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route
                path="/my-applications"
                element={
                  <ProtectedRoute allowedRoles={['job_seeker']}>
                    <div>Protected Seeker Applications</div>
                  </ProtectedRoute>
                }
              />
              <Route
                path="/employer/dashboard"
                element={
                  <ProtectedRoute allowedRoles={['employer', 'admin']}>
                    <div>Employer Dashboard Success</div>
                  </ProtectedRoute>
                }
              />
            </Routes>
          </MemoryRouter>
        </AuthContext.Provider>
      )
    }

    render(<StatefulLogoutSwitchApp />)
    expect(await screen.findByText('Protected Seeker Applications')).toBeTruthy()

    // Click Logout in Navbar while on /my-applications
    fireEvent.click(screen.getByRole('button', { name: /Logout/i }))
    expect(await screen.findByRole('button', { name: /Login/i })).toBeTruthy()

    // Sign in as Employer -> must reach /employer/dashboard cleanly without Access Restricted
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'employer@test.dev' },
    })
    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: 'Password123!' },
    })
    fireEvent.submit(screen.getByRole('button', { name: /Login/i }).closest('form'))

    expect(await screen.findByText('Employer Dashboard Success')).toBeTruthy()
    cleanup()

    // Also guard explicit incompatible location.state.from directly on /login
    mockAuthState.user = null
    mockAuthState.isAuthenticated = false
    mockAuthState.login = async () => {
      const emp = { _id: 'e-2', role: 'employer', name: 'Emp 2' }
      mockAuthState.user = emp
      mockAuthState.isAuthenticated = true
      return emp
    }

    render(
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: '/my-applications' } }]}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/my-applications" element={<div>Forbidden Seeker Route</div>} />
          <Route path="/employer/dashboard" element={<div>Employer Fallback Dashboard</div>} />
        </Routes>
      </MemoryRouter>
    )

    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'emp2@test.dev' },
    })
    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: 'Password123!' },
    })
    fireEvent.submit(screen.getByRole('button', { name: /Login/i }).closest('form'))

    expect(await screen.findByText('Employer Fallback Dashboard')).toBeTruthy()
  })

  it('Phase 5.2.9: validates post-auth redirect paths strictly (protocol-relative, backslashes, auth routes, boundaries)', () => {
    expect(isRedirectAllowedForRole('//evil.com', 'job_seeker')).toBe(false)
    expect(isRedirectAllowedForRole('/\\evil.com', 'job_seeker')).toBe(false)
    expect(isRedirectAllowedForRole('/%2f/evil.com', 'job_seeker')).toBe(false)
    expect(isRedirectAllowedForRole('/%5cevil.com', 'job_seeker')).toBe(false)
    expect(isRedirectAllowedForRole('/jobs\nHost: evil', 'job_seeker')).toBe(false)
    expect(isRedirectAllowedForRole('/login', 'job_seeker')).toBe(false)
    expect(isRedirectAllowedForRole('/register', 'employer')).toBe(false)
    expect(isRedirectAllowedForRole('/login/callback', 'employer')).toBe(false)

    // Route-segment boundaries
    expect(isRedirectAllowedForRole('/employer/dashboard', 'job_seeker')).toBe(false)
    expect(isRedirectAllowedForRole('/employer', 'job_seeker')).toBe(false)
    expect(isRedirectAllowedForRole('/employer-faq', 'job_seeker')).toBe(true)
    expect(isRedirectAllowedForRole('/my-applications', 'employer')).toBe(false)
    expect(isRedirectAllowedForRole('/apply/job-123', 'employer')).toBe(false)
    expect(isRedirectAllowedForRole('/applying-guide', 'employer')).toBe(true)

    // Legitimate role destinations
    expect(isRedirectAllowedForRole('/apply/job-123', 'job_seeker')).toBe(true)
    expect(isRedirectAllowedForRole('/employer/dashboard', 'employer')).toBe(true)
    expect(isRedirectAllowedForRole('/employer/dashboard', 'admin')).toBe(true)
    expect(resolvePostAuthRedirect('/my-applications', 'employer', '/employer/dashboard')).toBe(
      '/employer/dashboard'
    )
    expect(resolvePostAuthRedirect('/apply/job-1?ref=home', 'job_seeker', '/jobs')).toBe(
      '/apply/job-1?ref=home'
    )
  })

  it('Phase 5.2.9: real AuthProvider handles delayed logout without bouncing back and handles failed logout API cleanly', async () => {
    authApi.fetchCurrentUser.mockResolvedValue({
      data: {
        user: {
          _id: 's-delay',
          role: 'job_seeker',
          name: 'Delayed Seeker',
          email: 'delayed@test.dev',
        },
      },
    })

    let resolveDelayedLogout
    authApi.logoutUser.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDelayedLogout = resolve
        })
    )

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/my-applications']}>
          <Navbar />
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/jobs" element={<div>Jobs Home After Login</div>} />
            <Route
              path="/my-applications"
              element={
                <ProtectedRoute allowedRoles={['job_seeker']}>
                  <div>Seeker Protected View</div>
                </ProtectedRoute>
              }
            />
            <Route
              path="/employer/dashboard"
              element={
                <ProtectedRoute allowedRoles={['employer', 'admin']}>
                  <div>Employer Dashboard After Logout</div>
                </ProtectedRoute>
              }
            />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    )

    expect(await screen.findByText('Seeker Protected View')).toBeTruthy()

    // Trigger logout with network delay in flight
    fireEvent.click(screen.getByRole('button', { name: /Logout/i }))

    // Immediately on /login while logoutUser() is still pending (must NOT redirect back to /my-applications)
    expect(await screen.findByRole('heading', { name: /Welcome Back/i })).toBeTruthy()
    expect(screen.queryByText('Seeker Protected View')).toBeNull()

    // Settle delayed logout API response
    resolveDelayedLogout({ success: true })
    await waitFor(() => {
      expect(toast.info).toHaveBeenCalledWith('You have been logged out.')
    })

    // Subsequent Job Seeker login lands on /jobs (not /my-applications)
    authApi.loginUser.mockResolvedValueOnce({
      data: {
        user: {
          _id: 's-delay',
          role: 'job_seeker',
          name: 'Delayed Seeker',
          email: 'delayed@test.dev',
        },
      },
    })
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'delayed@test.dev' },
    })
    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: 'Password123!' },
    })
    fireEvent.submit(screen.getByRole('button', { name: /Login/i }).closest('form'))
    expect(await screen.findByText('Jobs Home After Login')).toBeTruthy()

    // Failed logout API still clears local session on /login and notifies error toast, and Employer login lands cleanly
    authApi.logoutUser.mockRejectedValueOnce(new Error('Network error during logout'))
    fireEvent.click(screen.getByRole('button', { name: /Logout/i }))
    expect(await screen.findByRole('heading', { name: /Welcome Back/i })).toBeTruthy()
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to log out cleanly.')
    })

    authApi.loginUser.mockResolvedValueOnce({
      data: {
        user: {
          _id: 'e-delay',
          role: 'employer',
          name: 'Delayed Employer',
          email: 'emp-delay@test.dev',
        },
      },
    })
    fireEvent.change(screen.getByLabelText(/Email Address/i), {
      target: { value: 'emp-delay@test.dev' },
    })
    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: 'Password123!' },
    })
    fireEvent.submit(screen.getByRole('button', { name: /Login/i }).closest('form'))
    expect(await screen.findByText('Employer Dashboard After Logout')).toBeTruthy()
  })
})
