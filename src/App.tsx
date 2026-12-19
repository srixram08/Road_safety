import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { EcosystemProvider, useEcosystem } from './context/EcosystemContext.tsx';
import { getPostLoginPath } from './lib/viewport.ts';
import { CitizenSosPage } from './pages/CitizenSosPage.tsx';
import { CommandCenter } from './pages/CommandCenter.tsx';
import { DetectionPage } from './pages/DetectionPage.tsx';
import { DigitalTwinPage } from './pages/DigitalTwinPage.tsx';
import { FleetPage } from './pages/FleetPage.tsx';
import { HazardsPage } from './pages/HazardsPage.tsx';
import { HospitalsPage } from './pages/HospitalsPage.tsx';
import { IncidentsPage } from './pages/IncidentsPage.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { PredictivePage } from './pages/PredictivePage.tsx';
import { ReportsPage } from './pages/ReportsPage.tsx';
import { RespondersPage } from './pages/RespondersPage.tsx';
import { RoutingPage } from './pages/RoutingPage.tsx';
import { DevicesPage, SettingsPage, UsersPage } from './pages/SystemPages.tsx';

function AuthenticatedApp() {
  const { user, authReady } = useEcosystem();

  if (!authReady && !user) {
    return (
      <div className="min-h-screen bg-[#F4F5F7] text-[#4B5563] flex items-center justify-center text-sm font-medium">
        Loading RapidResQ X...
      </div>
    );
  }

  if (!user) {
    return (
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/sos" element={<CitizenSosPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/landing" element={<LandingPage />} />
      <Route path="/sos" element={<CitizenSosPage />} />
      <Route path="/login" element={<Navigate to={getPostLoginPath()} replace />} />
      <Route
        path="/*"
        element={
          <AppShell>
            <Routes>
              <Route path="/" element={<CommandCenter />} />
              <Route path="/sos-portal" element={<CitizenSosPage embedded />} />
              <Route path="/incidents" element={<IncidentsPage />} />
              <Route path="/detection" element={<DetectionPage />} />
              <Route path="/fleet" element={<FleetPage />} />
              <Route path="/hospitals" element={<HospitalsPage />} />
              <Route path="/routing" element={<RoutingPage />} />
              <Route path="/responders" element={<RespondersPage />} />
              <Route path="/hazards" element={<HazardsPage />} />
              <Route path="/digital-twin" element={<DigitalTwinPage />} />
              <Route path="/predictive" element={<PredictivePage />} />
              <Route path="/reports" element={<ReportsPage />} />
              <Route path="/devices" element={<DevicesPage />} />
              <Route path="/users" element={<UsersPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </AppShell>
        }
      />
    </Routes>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <EcosystemProvider>
          <AuthenticatedApp />
        </EcosystemProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
