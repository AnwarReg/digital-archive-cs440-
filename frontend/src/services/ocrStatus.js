export function ocrStatusLabel(job, loaded, error) {
  if (!loaded) return 'Checking status…'
  if (error) return 'Status unavailable'
  if (!job) return 'Not started'
  if (job.status === 'pending') return 'Queued'
  if (job.status === 'processing') return `Running (${job.pages_done} of ${job.pages_total} images)`
  if (job.status === 'done') return 'Done'
  if (job.status === 'failed') return 'Failed'
  if (job.status === 'cancelled') return 'Cancelled'
  return 'Status unavailable'
}
