import styles from './EditFileLink.module.css'

export default function EditFileLink({ id, reference, className = '', variant = 'default' }) {
  // The existing AuthGate admits only backend-approved archive users.
  return <a className={`${styles.link} ${variant === 'detail' ? styles.detailLink : ''} ${className}`} href={`#${new URLSearchParams({ view: 'edit', id })}`}
    aria-label={`Edit archive ${reference}`}>{variant === 'detail' ? <>Edit<br />archive</> : 'Edit archive'}</a>
}
