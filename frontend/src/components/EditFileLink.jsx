import styles from './EditFileLink.module.css'

export default function EditFileLink({ id, reference, className = '' }) {
  // The existing AuthGate admits only backend-approved archive users.
  return <a className={`${styles.link} ${className}`} href={`#${new URLSearchParams({ view: 'edit', id })}`}
    aria-label={`Edit file ${reference}`}>Edit file <span aria-hidden="true">→</span></a>
}
