/** Availability is separate from the saved preference; do not rewrite inactive values. */
export function customerEmailOptionActive(id: string): boolean {
  return id === 'job_completed' || id === 'job_booked';
}
