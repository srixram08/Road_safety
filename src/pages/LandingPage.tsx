import { lazy, Suspense, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Building2,
  Check,
  Cpu,
  Menu,
  Radio,
  Route as RouteIcon,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';

const HeroAmbulanceScene = lazy(() =>
  import('../components/three/HeroAmbulanceScene.tsx').then((m) => ({
    default: m.HeroAmbulanceScene,
  })),
);
const DigitalTwinScene = lazy(() =>
  import('../components/three/DigitalTwinScene.tsx').then((m) => ({
    default: m.DigitalTwinScene,
  })),
);

const IMG_HERO_AMBULANCE = '/src/assets/images/hero_ambulance_studio_1797669271965.jpg';
const IMG_EDGE_SENSOR = '/src/assets/images/feature_edge_sensor_1797669273103.jpg';
const IMG_HOSPITAL_BAY = '/src/assets/images/feature_hospital_readiness_1797669274212.jpg';
const IMG_ROUTE_CORRIDOR = '/src/assets/images/feature_route_corridor_1797669271820.jpg';

const ARCH_STAGES = [
  {
    id: 'iot',
    step: '01',
    title: 'IoT Telemetry',
    subtitle: 'Vehicle & roadside sensors',
    detail:
      'Onboard ESP32 and MPU6050 6-axis IMU units capture linear acceleration, angular rotation, pre-impact speed, and GPS coordinates with hardware key or MQTT authentication.',
    outputs: ['6-axis g-force & gyro streams', 'GPS location stamp', 'Manual SOS trigger'],
  },
  {
    id: 'edge',
    step: '02',
    title: 'Edge Intelligence',
    subtitle: 'Noise filtering & offline queue',
    detail:
      'Low-pass damping suppresses potholes and hard-braking spikes while flagging probable frontal, side, and rollover events. Events queue locally with exponential backoff during outages.',
    outputs: ['Anomaly score & classification', 'Unique event deduplication', 'Offline retry buffer'],
  },
  {
    id: 'decision',
    step: '03',
    title: 'Decision Engine',
    subtitle: 'Priority & joint optimization',
    detail:
      'Explainable scoring maps evidence into priority tiers for human verification. The joint optimizer ranks ambulance–hospital–route combinations while enforcing hard availability constraints.',
    outputs: ['Transparent factor breakdown', 'Joint dispatch cost ranking', 'Hospital capability matching'],
  },
  {
    id: 'coord',
    step: '04',
    title: 'Emergency Coordination',
    subtitle: 'Live command & field sync',
    detail:
      'Role-secured WebSockets keep coordinators, ambulance crews, hospital ER desks, and nearby first responders synchronized from incident confirmation through hospital handover.',
    outputs: ['Verified RBAC mission flow', 'Hospital accept/reject loop', 'Secondary hazard alerts'],
  },
  {
    id: 'predict',
    step: '05',
    title: 'Predictive Analytics',
    subtitle: 'Risk & Digital Twin replay',
    detail:
      'Historical and simulated corridor metrics highlight peak-risk zones while the Digital Twin benchmarks nearest-unit rules against joint optimization under traffic and outage stress.',
    outputs: ['Corridor risk index curves', 'Comparative strategy replay', 'Precision / Recall / F1 audit'],
  },
];

export function LandingPage() {
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeStageId, setActiveStageId] = useState(ARCH_STAGES[0].id);

  const activeStage = ARCH_STAGES.find((s) => s.id === activeStageId) ?? ARCH_STAGES[0];

  return (
    <div className="min-h-screen bg-white text-[#17191D]">
      {/* Sticky Top Navigation Bar */}
      <header className="sticky top-0 z-40 h-16 bg-white/95 border-b border-[#E5E7EB]">
        <div className="max-w-[1320px] h-full mx-auto px-5 lg:px-8 flex items-center justify-between gap-8">
          <Link to="/" className="text-lg font-bold tracking-tight text-[#17191D] whitespace-nowrap shrink-0 flex items-center gap-2.5">
            <span className="inline-flex w-7 h-7 rounded-md bg-[#E52B32] text-white items-center justify-center font-mono text-xs font-bold">
              RX
            </span>
            <span>RapidResQ X</span>
          </Link>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#4B5563]">
            <a href="#platform" className="hover:text-[#17191D] transition-colors whitespace-nowrap shrink-0">
              Platform
            </a>
            <a href="#technology" className="hover:text-[#17191D] transition-colors whitespace-nowrap shrink-0">
              Technology
            </a>
            <a href="#features" className="hover:text-[#17191D] transition-colors whitespace-nowrap shrink-0">
              Features
            </a>
            <a href="#digital-twin" className="hover:text-[#17191D] transition-colors whitespace-nowrap shrink-0">
              Digital Twin
            </a>
            <a href="#about" className="hover:text-[#17191D] transition-colors whitespace-nowrap shrink-0">
              About
            </a>
          </nav>

          <div className="hidden md:flex items-center gap-4 shrink-0">
            <Link
              to="/sos"
              className="text-sm font-semibold text-[#E52B32] hover:text-[#D02229] transition-colors whitespace-nowrap shrink-0"
            >
              Citizen SOS
            </Link>
            <Link
              to="/login"
              className="text-sm font-medium text-[#17191D] hover:text-[#E52B32] transition-colors whitespace-nowrap shrink-0"
            >
              Login
            </Link>
            <button
              onClick={() => navigate('/login')}
              className="px-4 py-2 text-sm font-medium bg-[#E52B32] hover:bg-[#D02229] text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Launch Platform
            </button>
          </div>

          <button
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="md:hidden p-2 text-[#17191D] cursor-pointer"
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden bg-white border-b border-[#E5E7EB] px-5 py-4 space-y-3">
            <a href="#platform" onClick={() => setMobileMenuOpen(false)} className="block text-sm font-medium text-[#4B5563]">
              Platform
            </a>
            <a href="#technology" onClick={() => setMobileMenuOpen(false)} className="block text-sm font-medium text-[#4B5563]">
              Technology
            </a>
            <a href="#features" onClick={() => setMobileMenuOpen(false)} className="block text-sm font-medium text-[#4B5563]">
              Features
            </a>
            <a href="#digital-twin" onClick={() => setMobileMenuOpen(false)} className="block text-sm font-medium text-[#4B5563]">
              Digital Twin
            </a>
            <a href="#about" onClick={() => setMobileMenuOpen(false)} className="block text-sm font-medium text-[#4B5563]">
              About
            </a>
            <div className="pt-2 border-t border-[#E5E7EB] flex items-center gap-3">
              <Link to="/login" className="px-4 py-2 text-sm font-medium border border-[#D1D5DB] text-[#17191D] rounded-md">
                Login
              </Link>
              <button
                onClick={() => navigate('/login')}
                className="flex-1 px-4 py-2 text-sm font-medium bg-[#E52B32] text-white rounded-md cursor-pointer"
              >
                Launch Platform
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Hero Section */}
      <section className="bg-[#F4F5F7] border-b border-[#E5E7EB] overflow-hidden">
        <div className="max-w-[1320px] mx-auto px-5 lg:px-8 py-14 lg:py-20 grid lg:grid-cols-12 gap-10 lg:gap-8 items-center">
          <div className="lg:col-span-5 space-y-6">
            <p className="text-xs font-medium tracking-wide text-[#E52B32]">
              Every Second. Every Life. Connected.
            </p>
            <h1 className="text-[clamp(2.4rem,4.4vw,3.9rem)] font-bold leading-[1.06] tracking-tight text-[#17191D] [text-wrap:balance]">
              Seconds Matter. We Make Them Count.
            </h1>
            <p className="text-base text-[#4B5563] leading-relaxed max-w-lg">
              An intelligent road safety and emergency coordination ecosystem connecting accident detection, ambulance dispatch, hospital readiness, and real-time response intelligence.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <a
                href="#platform"
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium bg-[#E52B32] hover:bg-[#D02229] text-white rounded-md transition-colors whitespace-nowrap"
              >
                Explore Platform
                <ArrowRight className="w-4 h-4" />
              </a>
              <button
                onClick={() => navigate('/login')}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium bg-white hover:bg-[#ECEEF2] border border-[#D1D5DB] text-[#17191D] rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                Access Command Center
              </button>
            </div>
            <div className="pt-4 border-t border-[#E5E7EB] flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-[#6B7280]">
              <span>Drag or move cursor to inspect 3D unit</span>
              <span aria-hidden="true">·</span>
              <span>Coimbatore operational grid</span>
            </div>
          </div>

          <div className="lg:col-span-7 relative">
            <Suspense
              fallback={
                <div className="w-full h-[360px] lg:h-[460px] rounded-xl overflow-hidden bg-[#ECEEF2] border border-[#E5E7EB]">
                  <img
                    src={IMG_HERO_AMBULANCE}
                    alt="RapidResQ X emergency ambulance"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              }
            >
              <HeroAmbulanceScene />
            </Suspense>
          </div>
        </div>
      </section>

      {/* Honest Statistics Strip */}
      <section className="bg-white border-b border-[#E5E7EB]">
        <div className="max-w-[1320px] mx-auto px-5 lg:px-8 grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#E5E7EB]">
          {[
            { value: '14', label: 'Integrated Modules', note: 'Unified operational workspace' },
            { value: 'Real-Time', label: 'Incident Monitoring', note: 'Verified WebSocket & map sync' },
            { value: 'Joint', label: 'Intelligent Dispatch', note: 'Ambulance, hospital & route cost' },
            { value: 'Offline-First', label: 'Event Reliability', note: 'Exponential backoff retry queue' },
          ].map((stat) => (
            <div key={stat.label} className="py-8 px-4 lg:px-8 first:pl-4 lg:first:pl-0">
              <div className="text-2xl lg:text-3xl font-bold text-[#17191D] font-mono tabular-nums">
                {stat.value}
              </div>
              <div className="text-sm font-medium text-[#17191D] mt-1">{stat.label}</div>
              <div className="text-xs text-[#6B7280] mt-0.5">{stat.note}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Platform Overview & 6 Capabilities */}
      <section id="platform" className="bg-white py-20">
        <div className="max-w-[1320px] mx-auto px-5 lg:px-8 space-y-14">
          <div className="max-w-2xl space-y-3">
            <p className="text-xs font-medium text-[#E52B32]">Platform overview</p>
            <h2 className="text-3xl lg:text-4xl font-bold tracking-tight text-[#17191D] [text-wrap:balance]">
              One Ecosystem. Complete Emergency Response.
            </h2>
            <p className="text-base text-[#4B5563] leading-relaxed">
              Every step from onboard sensor impact to trauma bay acceptance shares one authoritative state layer with role-based verification.
            </p>
          </div>

          <div id="features" className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {/* 01. Smart Accident Detection */}
            <article className="bg-[#F4F5F7] border border-[#E5E7EB] rounded-lg overflow-hidden flex flex-col transition-transform duration-200 hover:-translate-y-0.5">
              <div className="aspect-[4/3] bg-[#ECEEF2] overflow-hidden">
                <img
                  src={IMG_EDGE_SENSOR}
                  alt="Automotive crash-detection telemetry hardware module"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-6 space-y-2.5 flex-1">
                <div className="text-xs font-mono text-[#E52B32]">01. Hardware &amp; simulation</div>
                <h3 className="text-lg font-bold text-[#17191D]">Smart Accident Detection</h3>
                <p className="text-sm text-[#4B5563] leading-relaxed">
                  Captures 6-axis acceleration, angular velocity, speed, and GPS coordinates from ESP32 + MPU6050 nodes or simulation controls with instant Manual SOS.
                </p>
              </div>
            </article>

            {/* 02. Hospital Matching */}
            <article className="bg-[#F4F5F7] border border-[#E5E7EB] rounded-lg overflow-hidden flex flex-col transition-transform duration-200 hover:-translate-y-0.5">
              <div className="aspect-[4/3] bg-[#ECEEF2] overflow-hidden">
                <img
                  src={IMG_HOSPITAL_BAY}
                  alt="Modern urban trauma hospital emergency bay"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-6 space-y-2.5 flex-1">
                <div className="text-xs font-mono text-[#20A36B]">04. Readiness verification</div>
                <h3 className="text-lg font-bold text-[#17191D]">Hospital Matching</h3>
                <p className="text-sm text-[#4B5563] leading-relaxed">
                  Matches incident priority against ICU capacity, ED readiness, trauma capabilities, and live hospital accept/reject responses—flagging unverified beds transparently.
                </p>
              </div>
            </article>

            {/* 03. Route Optimization */}
            <article className="bg-[#F4F5F7] border border-[#E5E7EB] rounded-lg overflow-hidden flex flex-col transition-transform duration-200 hover:-translate-y-0.5">
              <div className="aspect-[4/3] bg-[#ECEEF2] overflow-hidden">
                <img
                  src={IMG_ROUTE_CORRIDOR}
                  alt="Elevated isometric city corridor with highlighted emergency route"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-6 space-y-2.5 flex-1">
                <div className="text-xs font-mono text-[#238BFF]">05. Corridor navigation</div>
                <h3 className="text-lg font-bold text-[#17191D]">Route Optimization</h3>
                <p className="text-sm text-[#4B5563] leading-relaxed">
                  Computes fastest and bypass corridors using OSRM live geometry with automatic local fallback, traffic multipliers, and active hazard avoidance.
                </p>
              </div>
            </article>

            {/* 04. Edge Intelligence (clean typographic architectural card) */}
            <article className="bg-white border border-[#E5E7EB] rounded-lg p-6 space-y-4">
              <div className="w-10 h-10 rounded-md bg-[#F4F5F7] border border-[#E5E7EB] flex items-center justify-center text-[#17191D]">
                <Cpu className="w-5 h-5" />
              </div>
              <div className="space-y-1.5">
                <div className="text-xs font-mono text-[#6B7280]">02. Onboard filtering</div>
                <h3 className="text-lg font-bold text-[#17191D]">Edge Intelligence</h3>
                <p className="text-sm text-[#4B5563] leading-relaxed">
                  Low-pass damping suppresses pothole and hard-braking noise, while the offline event queue guarantees zero lost alerts with deduplicated retries.
                </p>
              </div>
              <ul className="space-y-1.5 text-xs text-[#4B5563] pt-2 border-t border-[#E5E7EB]">
                <li className="flex items-center gap-2"><Check className="w-3.5 h-3.5 text-[#20A36B]" /> Impact &amp; gyro threshold tuning</li>
                <li className="flex items-center gap-2"><Check className="w-3.5 h-3.5 text-[#20A36B]" /> Countdown false-alarm cancellation</li>
              </ul>
            </article>

            {/* 05. Intelligent Dispatch */}
            <article className="bg-white border border-[#E5E7EB] rounded-lg p-6 space-y-4">
              <div className="w-10 h-10 rounded-md bg-[#F4F5F7] border border-[#E5E7EB] flex items-center justify-center text-[#E52B32]">
                <RouteIcon className="w-5 h-5" />
              </div>
              <div className="space-y-1.5">
                <div className="text-xs font-mono text-[#6B7280]">03. Joint optimization</div>
                <h3 className="text-lg font-bold text-[#17191D]">Intelligent Dispatch</h3>
                <p className="text-sm text-[#4B5563] leading-relaxed">
                  Evaluates every feasible ambulance–hospital–route tuple minimizing total travel time, suitability penalties, and resource constraints under human sign-off.
                </p>
              </div>
              <ul className="space-y-1.5 text-xs text-[#4B5563] pt-2 border-t border-[#E5E7EB]">
                <li className="flex items-center gap-2"><Check className="w-3.5 h-3.5 text-[#20A36B]" /> Hard exclusion of unavailable units</li>
                <li className="flex items-center gap-2"><Check className="w-3.5 h-3.5 text-[#20A36B]" /> Auditable override controls</li>
              </ul>
            </article>

            {/* 06. First Responder Network */}
            <article className="bg-white border border-[#E5E7EB] rounded-lg p-6 space-y-4">
              <div className="w-10 h-10 rounded-md bg-[#F4F5F7] border border-[#E5E7EB] flex items-center justify-center text-[#238BFF]">
                <Users className="w-5 h-5" />
              </div>
              <div className="space-y-1.5">
                <div className="text-xs font-mono text-[#6B7280]">06. Community response</div>
                <h3 className="text-lg font-bold text-[#17191D]">First Responder Network</h3>
                <p className="text-sm text-[#4B5563] leading-relaxed">
                  Coordinates certified nearby responders alongside ambulance dispatch and broadcasts secondary hazard zones to warn approaching corridor traffic.
                </p>
              </div>
              <ul className="space-y-1.5 text-xs text-[#4B5563] pt-2 border-t border-[#E5E7EB]">
                <li className="flex items-center gap-2"><Check className="w-3.5 h-3.5 text-[#20A36B]" /> Live availability &amp; assist state</li>
                <li className="flex items-center gap-2"><Check className="w-3.5 h-3.5 text-[#20A36B]" /> Geofenced warning broadcasts</li>
              </ul>
            </article>
          </div>
        </div>
      </section>

      {/* Digital Twin Dark Showcase */}
      <section id="digital-twin" className="bg-[#17191D] text-white py-20 border-y border-[#25282D]">
        <div className="max-w-[1320px] mx-auto px-5 lg:px-8 grid lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-5 space-y-6">
            <p className="text-xs font-medium text-[#F04444]">Emergency Response Digital Twin</p>
            <h2 className="text-3xl lg:text-4xl font-bold tracking-tight text-white [text-wrap:balance]">
              Simulate. Optimize. Respond.
            </h2>
            <p className="text-base text-[#D1D5DB] leading-relaxed">
              Evaluate emergency response strategies in a dynamic 3D environment before real-world deployment. Compare nearest-unit dispatch against joint optimization under gridlock, outages, breakdowns, and hospital rejections.
            </p>
            <div className="grid grid-cols-2 gap-4 pt-2 border-t border-[#2D3139] text-xs">
              <div>
                <div className="font-semibold text-white">Strategy Benchmarking</div>
                <div className="text-[#9CA3AF] mt-0.5">Nearest vs. joint optimizer</div>
              </div>
              <div>
                <div className="font-semibold text-white">Failure Stress Tests</div>
                <div className="text-[#9CA3AF] mt-0.5">Outages, breakdowns &amp; rejections</div>
              </div>
            </div>
            <button
              onClick={() => navigate('/login')}
              className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium bg-[#E52B32] hover:bg-[#D02229] text-white rounded-md transition-colors cursor-pointer"
            >
              Explore Digital Twin
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="lg:col-span-7">
            <Suspense
              fallback={
                <div className="w-full h-[360px] lg:h-[420px] rounded-xl overflow-hidden border border-[#2D3139] bg-[#25282D]">
                  <img
                    src={IMG_ROUTE_CORRIDOR}
                    alt="Digital Twin simulated road network"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover opacity-80"
                  />
                </div>
              }
            >
              <DigitalTwinScene />
            </Suspense>
            <div className="mt-3 flex flex-wrap items-center gap-5 text-xs text-[#9CA3AF]">
              <span className="inline-flex items-center gap-2">
                <span className="w-3 h-0.5 bg-[#238BFF]" /> Optimal corridor
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="w-3 h-0.5 bg-[#E52B32]" /> Alternative bypass
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#20A36B]" /> Receiving hospital
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Interactive Technology Architecture */}
      <section id="technology" className="bg-white py-20 border-b border-[#E5E7EB]">
        <div className="max-w-[1320px] mx-auto px-5 lg:px-8 space-y-10">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-medium text-[#238BFF]">System architecture</p>
            <h2 className="text-3xl font-bold tracking-tight text-[#17191D]">
              End-to-End Connected Stack
            </h2>
            <p className="text-sm text-[#4B5563]">
              Select any stage in the pipeline to inspect its exact role in the RapidResQ X runtime.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {ARCH_STAGES.map((stage) => {
              const active = stage.id === activeStageId;
              return (
                <button
                  key={stage.id}
                  onClick={() => setActiveStageId(stage.id)}
                  className={`text-left p-4 rounded-lg border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#17191D] border-[#17191D] text-white'
                      : 'bg-[#F4F5F7] border-[#E5E7EB] text-[#17191D] hover:bg-[#ECEEF2]'
                  }`}
                >
                  <div className={`text-xs font-mono ${active ? 'text-[#F04444]' : 'text-[#6B7280]'}`}>
                    {stage.step}
                  </div>
                  <div className="text-sm font-bold mt-1">{stage.title}</div>
                  <div className={`text-xs mt-1 ${active ? 'text-[#D1D5DB]' : 'text-[#6B7280]'}`}>
                    {stage.subtitle}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="bg-[#F4F5F7] border border-[#E5E7EB] rounded-lg p-6 lg:p-8 grid lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 space-y-2">
              <div className="text-xs font-mono text-[#E52B32]">Stage {activeStage.step}</div>
              <h3 className="text-xl font-bold text-[#17191D]">{activeStage.title}</h3>
              <p className="text-sm text-[#4B5563] leading-relaxed">{activeStage.detail}</p>
            </div>
            <div className="lg:col-span-5 lg:border-l lg:border-[#E5E7EB] lg:pl-6 space-y-2">
              <div className="text-xs font-medium text-[#6B7280]">Primary outputs</div>
              <ul className="space-y-2">
                {activeStage.outputs.map((out) => (
                  <li key={out} className="text-sm text-[#17191D] flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#20A36B] shrink-0" />
                    {out}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section id="about" className="bg-[#F4F5F7] py-20">
        <div className="max-w-[1320px] mx-auto px-5 lg:px-8 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
          <div className="max-w-2xl space-y-3">
            <h2 className="text-3xl lg:text-4xl font-bold tracking-tight text-[#17191D] [text-wrap:balance]">
              The Future of Emergency Response Starts Here.
            </h2>
            <p className="text-base text-[#4B5563]">
              Sign in with Google for verified backend operations or explore all 14 modules immediately through isolated local sandbox roles.
            </p>
          </div>
          <button
            onClick={() => navigate('/login')}
            className="inline-flex items-center justify-center gap-2 px-6 py-3.5 text-sm font-bold bg-[#E52B32] hover:bg-[#D02229] text-white rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Launch RapidResQ X
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="bg-white border-t border-[#E5E7EB] py-10">
        <div className="max-w-[1320px] mx-auto px-5 lg:px-8 flex flex-col md:flex-row md:items-center justify-between gap-6 text-xs text-[#6B7280]">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex w-6 h-6 rounded bg-[#E52B32] text-white items-center justify-center font-mono text-[10px] font-bold">
              RX
            </span>
            <span className="font-bold text-[#17191D]">RapidResQ X</span>
            <span aria-hidden="true">·</span>
            <span>Every Second. Every Life. Connected.</span>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <a href="#platform" className="hover:text-[#17191D] transition-colors">Platform</a>
            <a href="#technology" className="hover:text-[#17191D] transition-colors">Technology</a>
            <a href="#digital-twin" className="hover:text-[#17191D] transition-colors">Digital Twin</a>
            <Link to="/login" className="hover:text-[#17191D] transition-colors">Command Center</Link>
          </div>
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5"><Radio className="w-3.5 h-3.5" /> IoT</span>
            <span className="inline-flex items-center gap-1.5"><Building2 className="w-3.5 h-3.5" /> Hospitals</span>
            <span className="inline-flex items-center gap-1.5"><Activity className="w-3.5 h-3.5" /> Digital Twin</span>
            <span>© {new Date().getFullYear()} RapidResQ X</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
