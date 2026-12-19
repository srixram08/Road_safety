import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Ambulance,
  ArrowLeft,
  ArrowRight,
  Building2,
  Car,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Shield,
  Siren,
  Users,
} from 'lucide-react';
import { DEMO_ACCOUNTS, useEcosystem } from '../context/EcosystemContext.tsx';
import { getPostLoginPath } from '../lib/viewport.ts';
import type { UserRole } from '../types/ecosystem.ts';

const LOGIN_AMBULANCE_URL = '/src/assets/images/login_ambulance_graphite_1797669274381.jpg';

const ROLE_TILE_META: Record<UserRole, { label: string; short: string; icon: typeof Shield }> = {
  'Emergency Coordinator': { label: 'Officer Login', short: 'Dispatch & ops', icon: Siren },
  'Super Administrator': { label: 'Super Admin', short: 'System & RBAC', icon: Shield },
  'Ambulance Operator': { label: 'Ambulance', short: 'Mission crew', icon: Ambulance },
  'Hospital Administrator': { label: 'Hospital ER', short: 'Beds & intake', icon: Building2 },
  'First Responder': { label: 'Responder', short: 'Scene assist', icon: Users },
  'Vehicle User': { label: 'Vehicle User', short: 'Telemetry & SOS', icon: Car },
};

const ROLE_ORDER: UserRole[] = [
  'Emergency Coordinator',
  'Super Administrator',
  'Ambulance Operator',
  'Hospital Administrator',
  'First Responder',
  'Vehicle User',
];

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
            <Link to="/landing" className="flex items-center gap-2.5 text-[#17191D]">
              <span className="inline-flex w-7 h-7 rounded bg-[#E52B32] items-center justify-center font-mono text-xs font-bold text-white">
                RX
              </span>
              <span className="text-base font-bold">RapidResQ X</span>
            </Link>
            <Link to="/landing" className="text-xs font-medium text-[#6B7280] hover:text-[#17191D]">
              Overview
            </Link>
          </div>

          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#FEF2F2] border border-[#FECACA] text-[11px] font-semibold text-[#E52B32]">
              Citizen Portal
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-[#17191D]">
              Welcome to RapidResQ X
            </h2>
            <p className="text-sm text-[#6B7280]">
              Sign in as a citizen or open emergency SOS immediately.
            </p>
          </div>

          {/* Primary Citizen Access */}
          <div className="p-4 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] space-y-3">
            <button
              onClick={() => void handleGoogleLogin()}
              disabled={signingIn}
              className="w-full flex items-center justify-center gap-2.5 px-4 py-3 bg-[#17191D] hover:bg-[#25282D] text-white font-semibold text-sm rounded-md transition-colors cursor-pointer disabled:opacity-60"
            >
              {signingIn ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              {signingIn ? 'Authenticating...' : 'Continue with Google'}
            </button>

            <Link
              to="/sos"
              className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-[#E52B32] hover:bg-[#D02229] text-white font-semibold text-sm rounded-md transition-colors"
            >
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>Citizen SOS (No Sign-In)</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </Link>

            {authError && (
              <div
                role="alert"
                className="text-xs text-[#E52B32] bg-[#FEF2F2] border border-[#FECACA] rounded-md px-3 py-2"
              >
                {authError}
              </div>
            )}
            <p className="text-[11px] text-[#6B7280] text-center leading-relaxed">
              Verified Google Sign-In works for both citizens and authorized officers (RBAC enforced server-side).
            </p>
          </div>

          {/* Secondary Officer & Role Sandbox Tiles */}
          <div className="space-y-3">
            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-[#E5E7EB]" />
              </div>
              <div className="relative flex justify-center text-[11px]">
                <span className="bg-white px-3 font-medium text-[#6B7280]">
                  Officer Login & Other Roles (Local Sandbox)
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {ROLE_ORDER.map((role) => {
                const acct = DEMO_ACCOUNTS.find((a) => a.role === role);
                if (!acct) return null;
                const meta = ROLE_TILE_META[role];
                const Icon = meta.icon;
                const isOfficer = role === 'Emergency Coordinator';
                return (
                  <button
                    key={role}
                    onClick={() => handleDemoLogin(role)}
                    title={`${role} — ${meta.short}`}
                    aria-label={`${meta.label} (${role})`}
                    className={`flex flex-col items-start gap-1.5 p-2.5 rounded-lg border text-left transition-colors cursor-pointer group ${
                      isOfficer
                        ? 'bg-[#17191D] border-[#17191D] text-white hover:bg-[#25282D]'
                        : 'bg-white border-[#E5E7EB] text-[#17191D] hover:border-[#E52B32] hover:bg-[#FEF2F2]/40'
                    }`}
                  >
                    <span
                      className={`inline-flex w-7 h-7 rounded-md items-center justify-center ${
                        isOfficer
                          ? 'bg-[#E52B32] text-white'
                          : 'bg-[#F4F5F7] text-[#4B5563] group-hover:bg-[#FEF2F2] group-hover:text-[#E52B32]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0 w-full">
                      <div
                        className={`text-xs font-semibold truncate ${
                          isOfficer ? 'text-white' : 'text-[#17191D] group-hover:text-[#E52B32]'
                        }`}
                      >
                        {meta.label}
                      </div>
                      <div
                        className={`text-[10px] truncate mt-0.5 ${
                          isOfficer ? 'text-[#C5CAD3]' : 'text-[#6B7280]'
                        }`}
                      >
                        {meta.short}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            <p className="text-[11px] text-[#6B7280] leading-relaxed text-center">
              Sandbox role tiles run locally and never bypass Firebase authentication or live backend authorization.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
