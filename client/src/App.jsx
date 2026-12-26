import { BrowserRouter, Routes, Route, Link } from 'react-router-dom'
import { ToastContainer } from 'react-toastify'
import 'react-toastify/dist/ReactToastify.css'
import { AuthProvider } from './context/AuthProvider.jsx'
import ProtectedRoute from './components/ProtectedRoute.jsx'
import Navbar from './components/Navbar'
import Footer from './components/Footer'
import Home from './pages/Home'
import Jobs from './pages/Jobs'
import JobDetails from './pages/JobDetails'
import ApplyJob from './pages/ApplyJob'
import Login from './pages/Login'
import Register from './pages/Register'
import MyApplications from './pages/MyApplications.jsx'
import EmployerDashboard from './pages/EmployerDashboard.jsx'
import './App.css'

function NotFoundPage() {
  return (
    <div className="status-page">
      <div className="status-card">
        <h2>Page Not Found</h2>
        <p>The page you are looking for does not exist.</p>
        <div className="status-actions">
          <Link to="/" className="apply-btn">
            Back to Home
          </Link>
          <Link to="/jobs" className="btn-secondary">
            Browse Jobs
          </Link>
        </div>
      </div>
    </div>
  )
}

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Navbar />

        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/jobs" element={<Jobs />} />
          <Route path="/job/:id" element={<JobDetails />} />
          <Route
            path="/apply/:id"
            element={
              <ProtectedRoute allowedRoles={['job_seeker']}>
                <ApplyJob />
              </ProtectedRoute>
            }
          />
          <Route
            path="/my-applications"
            element={
              <ProtectedRoute allowedRoles={['job_seeker']}>
                <MyApplications />
              </ProtectedRoute>
            }
          />
          <Route
            path="/employer/dashboard"
            element={
              <ProtectedRoute allowedRoles={['employer', 'admin']}>
                <EmployerDashboard />
              </ProtectedRoute>
            }
          />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>

        <Footer />
        <ToastContainer position="top-right" autoClose={3500} />
      </BrowserRouter>
    </AuthProvider>
  )
}

export default App
