import { Navigate, useSearchParams } from 'react-router-dom'

/**
 * Paystack redirects here after checkout with `?reference=...` (and `trxref`).
 * Billing performs the server-side verification, so forward the reference there
 * instead of teaching two pages about the payment flow.
 */
export function PaymentCallbackPage() {
  const [params] = useSearchParams()
  const reference = params.get('reference') ?? params.get('trxref')
  const target = reference
    ? `/app/billing?reference=${encodeURIComponent(reference)}`
    : '/app/billing'

  return <Navigate to={target} replace />
}
