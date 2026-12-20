function CompanyLogo({ company = '', companyLogoKey = '', variant = 'card' }) {
  const normalizedKey = (companyLogoKey || company).trim().toLowerCase()

  if (variant === 'featured') {
    if (normalizedKey.includes('google')) {
      return (
        <div className="company-logo google-logo">
          <span>G</span>
          <strong>{company || 'Google'}</strong>
        </div>
      )
    }

    if (normalizedKey.includes('microsoft')) {
      return (
        <div className="company-logo microsoft-logo">
          <div className="ms-symbol">
            <i />
            <i />
            <i />
            <i />
          </div>
          <strong>{company || 'Microsoft'}</strong>
        </div>
      )
    }

    if (normalizedKey.includes('amazon')) {
      return (
        <div className="company-logo amazon-logo">
          <strong>{(company || 'amazon').toLowerCase()}</strong>
        </div>
      )
    }

    return (
      <div className="company-logo company-logo-generic">
        <span className="company-badge-initial">
          {(company || 'J').charAt(0).toUpperCase()}
        </span>
        <strong>{company}</strong>
      </div>
    )
  }

  let brandClass = 'default-brand'
  if (normalizedKey.includes('google')) brandClass = 'google'
  else if (normalizedKey.includes('microsoft')) brandClass = 'microsoft'
  else if (normalizedKey.includes('amazon')) brandClass = 'amazon'
  else if (normalizedKey.includes('tech')) brandClass = 'tech'

  const wrapperClass = variant === 'details' ? 'details-logo' : 'jobs-company-logo'
  const label = brandClass === 'amazon' ? (company || 'amazon').toLowerCase() : company

  return (
    <div className={`${wrapperClass} ${brandClass}`}>
      <strong>{label}</strong>
    </div>
  )
}

export default CompanyLogo
