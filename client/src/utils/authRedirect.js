export function getRoleDashboard(role) {
  return role === 'employer' || role === 'admin'
    ? '/employer/dashboard'
    : '/my-applications'
}

export function getPostAuthLanding(role) {
  return role === 'employer' || role === 'admin'
    ? '/employer/dashboard'
    : '/jobs'
}

function matchesRoutePrefix(pathname, prefix) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

export function isRedirectAllowedForRole(targetPath, role) {
  if (typeof targetPath !== 'string') {
    return false
  }

  if (
    !targetPath.startsWith('/') ||
    targetPath.startsWith('//') ||
    /[\r\n\0\\]/.test(targetPath)
  ) {
    return false
  }

  const rawPathname = targetPath.split('?')[0].split('#')[0]
  let pathname
  try {
    pathname = decodeURIComponent(rawPathname)
  } catch {
    return false
  }

  if (pathname.startsWith('//') || pathname.includes('\\')) {
    return false
  }

  if (matchesRoutePrefix(pathname, '/login') || matchesRoutePrefix(pathname, '/register')) {
    return false
  }

  if (matchesRoutePrefix(pathname, '/employer')) {
    return role === 'employer' || role === 'admin'
  }

  if (matchesRoutePrefix(pathname, '/my-applications') || matchesRoutePrefix(pathname, '/apply')) {
    return role === 'job_seeker'
  }

  return true
}

export function resolvePostAuthRedirect(fromPath, role, fallback) {
  if (isRedirectAllowedForRole(fromPath, role)) {
    return fromPath
  }
  return fallback
}
