import styles from './EditorPageHeading.module.css'

export default function EditorPageHeading({ eyebrow, title, description }) {
  return <header className={styles.heading}>
    <p className={styles.eyebrow}>{eyebrow}</p>
    <h1>{title}</h1>
    {description && <p className={styles.description}>{description}</p>}
  </header>
}
