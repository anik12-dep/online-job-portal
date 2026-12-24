import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import ApplyJob from './ApplyJob.jsx'
import * as jobsApi from '../api/jobs.api.js'
import * as applicationsApi from '../api/applications.api.js'

vi.mock('../context/useAuth.js', () => ({
  useAuth: () => ({
    user: {
      name: 'Test Seeker',
      email: 'seeker@test.dev',
      role: 'job_seeker',
      profile: { phone: '555-0100' },
    },
  }),
}))

vi.mock('../api/jobs.api.js', () => ({
  fetchJobById: vi.fn(),
}))

vi.mock('../api/applications.api.js', () => ({
  createResumeUploadSession: vi.fn(),
  uploadFileToPresignedUrl: vi.fn(),
  submitJobApplicationWithSession: vi.fn(),
  submitJobApplication: vi.fn(),
}))

function renderApplyPage() {
  return render(
    <MemoryRouter initialEntries={['/apply/job-123']}>
      <Routes>
        <Route path="/apply/:id" element={<ApplyJob />} />
        <Route path="/my-applications" element={<div>My Applications</div>} />
      </Routes>
    </MemoryRouter>
  )
}

describe('ApplyJob pre-signed resume upload workflow', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    jobsApi.fetchJobById.mockResolvedValue({
      data: {
        job: {
          _id: 'job-123',
          title: 'Senior Full-Stack Engineer',
          company: 'JobNest',
          location: 'Remote',
          status: 'open',
        },
      },
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('displays upload progress while direct upload is in flight and blocks premature submission', async () => {
    let resolveUpload
    applicationsApi.createResumeUploadSession.mockResolvedValue({
      data: {
        mode: 'presigned',
        sessionId: 'a'.repeat(64),
        uploadUrl: 'https://r2.example.com/signed-put',
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        requiredHeaders: {
          'Content-Type': 'application/pdf',
          'x-amz-server-side-encryption': 'AES256',
        },
      },
    })

    applicationsApi.uploadFileToPresignedUrl.mockImplementation(({ onProgress }) => {
      onProgress(45)
      return new Promise((resolve) => {
        resolveUpload = resolve
      })
    })

    renderApplyPage()
    const fileInput = await screen.findByLabelText(/Upload Resume/i)
    const submitBtn = screen.getByRole('button', { name: /Submit Application/i })

    const pdfFile = new File(['%PDF-1.4\n'], 'resume.pdf', { type: 'application/pdf' })
    fireEvent.change(fileInput, { target: { files: [pdfFile] } })

    expect(await screen.findByText(/Uploading resume\.\.\. 45%/i)).toBeTruthy()
    expect(submitBtn.disabled).toBe(true)

    await act(async () => {
      resolveUpload()
    })

    expect(await screen.findByText(/Resume uploaded and ready/i)).toBeTruthy()
    expect(applicationsApi.uploadFileToPresignedUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: {
          'Content-Type': 'application/pdf',
          'x-amz-server-side-encryption': 'AES256',
        },
      })
    )
    expect(submitBtn.disabled).toBe(false)
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
  })

  it('displays upload failure feedback and disables submission when pre-signed PUT fails', async () => {
    applicationsApi.createResumeUploadSession.mockResolvedValue({
      data: {
        mode: 'presigned',
        sessionId: 'b'.repeat(64),
        uploadUrl: 'https://r2.example.com/signed-put',
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      },
    })
    applicationsApi.uploadFileToPresignedUrl.mockRejectedValue(
      new Error('Network error during resume upload.')
    )

    renderApplyPage()
    const fileInput = await screen.findByLabelText(/Upload Resume/i)
    const submitBtn = screen.getByRole('button', { name: /Submit Application/i })

    const pdfFile = new File(['%PDF-1.4\n'], 'resume.pdf', { type: 'application/pdf' })
    fireEvent.change(fileInput, { target: { files: [pdfFile] } })

    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByText(/Network error during resume upload/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Retry Upload/i })).toBeTruthy()
    expect(submitBtn.disabled).toBe(true)
  })

  it('handles expired upload sessions cleanly without calling application submission', async () => {
    const user = userEvent.setup()
    applicationsApi.createResumeUploadSession.mockResolvedValue({
      data: {
        mode: 'presigned',
        sessionId: 'c'.repeat(64),
        uploadUrl: 'https://r2.example.com/signed-put',
        expiresAt: new Date(Date.now() - 5000).toISOString(),
      },
    })
    applicationsApi.uploadFileToPresignedUrl.mockResolvedValue()

    renderApplyPage()
    const fileInput = await screen.findByLabelText(/Upload Resume/i)
    const coverInput = screen.getByLabelText(/Cover Letter/i)
    fireEvent.change(coverInput, {
      target: { value: 'I have extensive backend experience building APIs.' },
    })

    const pdfFile = new File(['%PDF-1.4\n'], 'resume.pdf', { type: 'application/pdf' })
    await user.upload(fileInput, pdfFile)

    await screen.findByText(/Resume uploaded and ready/i)
    const submitBtn = screen.getByRole('button', { name: /Submit Application/i })
    fireEvent.submit(submitBtn.closest('form'))

    expect(await screen.findByText(/upload session has expired/i)).toBeTruthy()
    expect(applicationsApi.submitJobApplicationWithSession).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Retry Upload/i })).toBeTruthy()
  })

  it('submits verified upload session successfully and prevents duplicate submissions', async () => {
    const user = userEvent.setup()
    let resolveSubmit
    applicationsApi.createResumeUploadSession.mockResolvedValue({
      data: {
        mode: 'presigned',
        sessionId: 'd'.repeat(64),
        uploadUrl: 'https://r2.example.com/signed-put',
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      },
    })
    applicationsApi.uploadFileToPresignedUrl.mockResolvedValue()
    applicationsApi.submitJobApplicationWithSession.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSubmit = resolve
        })
    )

    renderApplyPage()
    const fileInput = await screen.findByLabelText(/Upload Resume/i)
    fireEvent.change(screen.getByLabelText(/Cover Letter/i), {
      target: { value: 'Excited to contribute to the JobNest platform engineering team.' },
    })

    const pdfFile = new File(['%PDF-1.4\n'], 'resume.pdf', { type: 'application/pdf' })
    await user.upload(fileInput, pdfFile)
    await screen.findByText(/Resume uploaded and ready/i)

    const submitBtn = screen.getByRole('button', { name: /Submit Application/i })
    const form = submitBtn.closest('form')
    fireEvent.submit(form)
    fireEvent.submit(form)

    expect(applicationsApi.submitJobApplicationWithSession).toHaveBeenCalledTimes(1)
    expect(applicationsApi.submitJobApplicationWithSession).toHaveBeenCalledWith('job-123', {
      name: 'Test Seeker',
      email: 'seeker@test.dev',
      phone: '555-0100',
      coverLetter: 'Excited to contribute to the JobNest platform engineering team.',
      uploadSessionId: 'd'.repeat(64),
    })

    await act(async () => {
      resolveSubmit({ success: true })
    })

    await waitFor(() => {
      expect(screen.getByText(/Application Submitted!/i)).toBeTruthy()
    })
  })

  it('validates resume selection (rejecting invalid extension and >5MB files) and supports direct_multipart fallback', async () => {
    const user = userEvent.setup({ applyAccept: false })
    applicationsApi.createResumeUploadSession.mockResolvedValue({
      data: {
        mode: 'direct_multipart',
        sessionId: null,
        uploadUrl: null,
      },
    })
    applicationsApi.submitJobApplication.mockResolvedValue({ success: true })

    renderApplyPage()
    const fileInput = await screen.findByLabelText(/Upload Resume/i)
    const submitBtn = screen.getByRole('button', { name: /Submit Application/i })

    // Invalid extension
    const badFile = new File(['hello'], 'notes.txt', { type: 'text/plain' })
    await user.upload(fileInput, badFile)
    expect(await screen.findByText(/Only PDF, DOC, and DOCX resume files are allowed/i)).toBeTruthy()
    expect(applicationsApi.createResumeUploadSession).not.toHaveBeenCalled()

    // Oversized file (>5 MB)
    const bigFile = new File(['x'], 'huge.pdf', { type: 'application/pdf' })
    Object.defineProperty(bigFile, 'size', { value: 6 * 1024 * 1024 })
    await user.upload(fileInput, bigFile)
    expect(await screen.findByText(/Resume file size cannot exceed 5 MB/i)).toBeTruthy()
    expect(applicationsApi.createResumeUploadSession).not.toHaveBeenCalled()

    // Valid selection under local/direct_multipart mode
    const validFile = new File(['%PDF-1.4\n'], 'local-cv.pdf', { type: 'application/pdf' })
    await user.upload(fileInput, validFile)
    expect(await screen.findByText('local-cv.pdf')).toBeTruthy()
    await waitFor(() => expect(submitBtn.disabled).toBe(false))

    fireEvent.change(screen.getByLabelText(/Cover Letter/i), {
      target: { value: 'Applying with local direct multipart fallback workflow.' },
    })
    fireEvent.submit(submitBtn.closest('form'))

    await waitFor(() => {
      expect(applicationsApi.submitJobApplication).toHaveBeenCalledTimes(1)
      expect(screen.getByText(/Application Submitted!/i)).toBeTruthy()
    })
  })
})
