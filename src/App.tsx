import { QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { Toaster } from 'sonner'
import { AppShell } from '@/components/layout/AppShell'
import { PageLoader } from '@/components/ui/Feedback'
import { useAuth } from '@/hooks/useAuth'
import { queryClient } from '@/lib/queryClient'
import { AuthProvider } from '@/providers/AuthProvider'
import { AuthCallbackPage } from '@/pages/auth/AuthCallbackPage'
import { ForgotPasswordPage } from '@/pages/auth/ForgotPasswordPage'
import { LoginPage } from '@/pages/auth/LoginPage'
import { RegisterPage } from '@/pages/auth/RegisterPage'
import { ResetPasswordPage } from '@/pages/auth/ResetPasswordPage'
import { VerifyEmailPage } from '@/pages/auth/VerifyEmailPage'
import { BillingPage } from '@/pages/dashboard/BillingPage'
import { DashboardPage } from '@/pages/dashboard/DashboardPage'
import { DocumentDetailPage } from '@/pages/dashboard/DocumentDetailPage'
import { DocumentsPage } from '@/pages/dashboard/DocumentsPage'
import { HealthPage } from '@/pages/dashboard/HealthPage'
import { SettingsPage } from '@/pages/dashboard/SettingsPage'
import { LandingPage } from '@/pages/LandingPage'
import { NotFoundPage } from '@/pages/NotFoundPage'

function ProtectedRoute() {
  const { isAuthenticated, isLoading } = useAuth()
  if (isLoading) return <PageLoader label="Restoring your session…" />
  if (!isAuthenticated) return <Navigate to="/login" replace />
  return <Outlet />
}

function RouteCrossfade({ children }: { children: ReactNode }) {
  const location = useLocation()
  const lastRef = useRef({ pathname: location.pathname, element: children })
  const [previous, setPrevious] = useState<{ pathname: string; element: ReactNode } | null>(null)
  const exitRef = useRef<HTMLDivElement>(null)
  const enterRef = useRef<HTMLDivElement>(null)

  // Swap during render so the outgoing page is present in the very first painted frame.
  if (lastRef.current.pathname !== location.pathname) {
    setPrevious({ pathname: lastRef.current.pathname, element: lastRef.current.element })
    lastRef.current = { pathname: location.pathname, element: children }
  } else {
    lastRef.current.element = children
  }

  // Drive opacity from JS so screencasts capture each frame, not just the final composited state.
  useEffect(() => {
    if (!previous) return
    const exit = exitRef.current
    const enter = enterRef.current
    if (!exit || !enter) return
    const started = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const progress = Math.min((now - started) / 180, 1)
      exit.style.opacity = String(1 - progress)
      enter.style.opacity = String(progress)
      if (progress < 1) {
        frame = requestAnimationFrame(tick)
      } else {
        setPrevious(null)
      }
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [previous])

  return (
    <div className="route-crossfade">
      {previous && (
        <div
          ref={exitRef}
          key={`exit-${previous.pathname}`}
          className="route-layer route-exit"
          style={{ opacity: 1 }}
          aria-hidden
        >
          {previous.element}
        </div>
      )}
      <div
        ref={enterRef}
        key={`enter-${location.pathname}`}
        className="route-layer route-enter"
        style={{ opacity: previous ? 0 : 1 }}
      >
        {children}
      </div>
    </div>
  )
}

function AppLayout() {
  return (
    <AppShell>
      <RouteCrossfade>
        <Outlet />
      </RouteCrossfade>
    </AppShell>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <Toaster
            theme="dark"
            position="top-right"
            richColors
            toastOptions={{ className: '!bg-ink-900 !border-ink-700 !text-zinc-100' }}
          />
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/verify-email" element={<VerifyEmailPage />} />
            <Route path="/auth/callback" element={<AuthCallbackPage />} />

            <Route element={<ProtectedRoute />}>
              <Route path="/app" element={<AppLayout />}>
                <Route index element={<DashboardPage />} />
                <Route path="documents" element={<DocumentsPage />} />
                <Route path="documents/:id" element={<DocumentDetailPage />} />
                <Route path="billing" element={<BillingPage />} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="health" element={<HealthPage />} />
              </Route>
            </Route>

            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </AuthProvider>
      </QueryClientProvider>
    </BrowserRouter>
  )
}
