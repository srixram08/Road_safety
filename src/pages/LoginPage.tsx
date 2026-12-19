import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Loader2, ShieldCheck } from 'lucide-react';
import { DEMO_ACCOUNTS, useEcosystem } from '../context/EcosystemContext.tsx';
import { getPostLoginPath } from '../lib/viewport.ts';
import type { UserRole } from '../types/ecosystem.ts';

const LOGIN_AMBULANCE_URL = '/src/assets/images/login_ambulance_graphite_1797669274381.jpg';

const ROLE_SUMMARIES: Record<UserRole, string> = {
  'Super Administrator': 'Governance, devices, users, and audit logs',
  'Emergency Coordinator': 'Incident review, priority, dispatch, and routing',
  'Ambulance Operator': 'Assigned mission tracking and status updates',
  'Hospital Administrator': 'ED readiness, beds, and incoming case response',
  'First Responder': 'Nearby alerts, availability, and scene assist',
  'Vehicle User': 'ESP32 telemetry, crash test, and Manual SOS',
};

export function LoginPage() {
  const { loginWithGoogle, loginDemoRole } = useEcosystem();
  const navigate = useNavigate();
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const handleGoogleLogin = async () => {
    setAuthError(null);
    setSigningIn(true);
    try {
      await loginWithGoogle();
      // App.tsx redirects from /login to getPostLoginPath() once auth state resolves.
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Google Sign-In could not be completed. Please try again or enter a demo sandbox role.',
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleDemoLogin = (role: UserRole) => {
    loginDemoRole(role);
    navigate(getPostLoginPath(), { replace: true });
  };

  return (
    <div className="min-h-screen bg-white text-[#17191D] grid lg:grid-cols-12">
      {/* Left Graphite 3D Ambulance Panel */}
      <div className="relative hidden lg:flex lg:col-span-6 xl:col-span-7 flex-col justify-between p-12 bg-[#17191D] text-white overflow-hidden">
        <img
          src={LOGIN_AMBULANCE_URL}
          alt="RapidResQ X emergency ambulance in studio lighting"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-center opacity-80"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#17191D] via-[#17191D]/45 to-[#17191D]/55" />

        <div className="relative z-10 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5 text-white">
            <span className="inline-flex w-8 h-8 rounded-md bg-[#E52B32] items-center justify-center font-mono text-xs font-bold text-white">
              RX
            </span>
            <span className="text-lg font-bold tracking-tight">RapidResQ X</span>
          </Link>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#D1D5DB] hover:text-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to overview
          </Link>
        </div>

        <div className="relative z-10 max-w-lg space-y-4">
          {/* Subtle red route SVG line */}
          <svg
            viewBox="0 0 320 26"
            className="w-56 h-6 text-[#E52B32]"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M2 18 C 70 18, 92 6, 158 6 C 224 6, 246 18, 318 18"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            <circle cx="6" cy="18" r="4" fill="#E52B32" />
            <circle cx="314" cy="18" r="4" fill="#238BFF" />
          </svg>
          <h1 className="text-4xl font-bold tracking-tight leading-tight text-white">
            Every Second Counts.
          </h1>
          <p className="text-base text-[#D1D5DB] leading-relaxed">
            Connecting emergency intelligence with coordinated action.
          </p>
        </div>
      </div>

      {/* Right Crisp White Authentication Panel */}
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-center p-6 sm:p-10 lg:p-12 bg-white">
        <div className="w-full max-w-md mx-auto space-y-7">
          <div className="flex items-center justify-between lg:hidden">
            <Link to="/" className="flex items-center gap-2.5 text-[#17191D]">
              <span className="inline-flex w-7 h-7 rounded bg-[#E52B32] items-center justify-center font-mono text-xs font-bold text-white">
                RX
              </span>
              <span className="text-base font-bold">RapidResQ X</span>
            </Link>
            <Link to="/" className="text-xs font-medium text-[#6B7280] hover:text-[#17191D]">
              Overview
            </Link>
          </div>

          <div className="space-y-1.5">
            <h2 className="text-2xl font-bold tracking-tight text-[#17191D]">
              Welcome to RapidResQ X
            </h2>
            <p className="text-sm text-[#6B7280]">
              Sign in to access your emergency coordination workspace.
            </p>
          </div>

          <div className="space-y-3">
            <button
              onClick={() => void handleGoogleLogin()}
              disabled={signingIn}
              className="w-full flex items-center justify-center gap-2.5 px-4 py-3 bg-[#17191D] hover:bg-[#25282D] text-white font-medium text-sm rounded-md transition-colors cursor-pointer disabled:opacity-60"
            >
              {signingIn ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              {signingIn ? 'Authenticating...' : 'Continue with Google'}
            </button>
            {authError && (
              <div
                role="alert"
                className="text-xs text-[#E52B32] bg-[#FEF2F2] border border-[#FECACA] rounded-md px-3 py-2"
              >
                {authError}
              </div>
            )}
            <p className="text-xs text-[#6B7280] text-center">
              Verified Firebase Google Authentication with server-side RBAC enforcement.
            </p>
          </div>

          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-[#E5E7EB]" />
            </div>
            <div className="relative flex justify-center text-xs">
              <span className="bg-white px-3 font-medium text-[#6B7280]">
                Demo Access (Local Sandbox)
              </span>
            </div>
          </div>

          <div className="divide-y divide-[#E5E7EB] border border-[#E5E7EB] rounded-lg bg-[#F4F5F7] overflow-hidden">
            {DEMO_ACCOUNTS.map((acct) => (
              <button
                key={acct.role}
                onClick={() => handleDemoLogin(acct.role)}
                className="w-full flex items-center justify-between gap-4 px-4 py-3 text-left bg-white hover:bg-[#F4F5F7] transition-colors cursor-pointer group"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#17191D] group-hover:text-[#E52B32] truncate">
                    {acct.role}
                  </div>
                  <div className="text-xs text-[#6B7280] truncate mt-0.5">
                    {ROLE_SUMMARIES[acct.role]}
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#9CA3AF] group-hover:text-[#E52B32] shrink-0 transition-transform group-hover:translate-x-0.5" />
              </button>
            ))}
          </div>

          <p className="text-xs text-[#6B7280] leading-relaxed">
            Demo roles run inside an isolated client-side sandbox and never bypass Firebase authentication or live backend authorization.
          </p>
          <div className="pt-2 border-t border-[#E5E7EB]">
            <Link
              to="/sos"
              className="text-xs font-semibold text-[#E52B32] hover:text-[#D02229] inline-flex items-center gap-1.5"
            >
              Report an emergency without signing in (Citizen SOS) <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
