import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/AppShell";
import { ErrorState, LoadingState } from "./components/ui";
import { apiGet } from "./lib/api";
import { SessionContext } from "./lib/session";
import type { Session } from "./lib/types";
import { useApi } from "./lib/useApi";
import { Dashboard } from "./pages/Dashboard";
import { Logs } from "./pages/Logs";
import { Recordings } from "./pages/Recordings";
import { Settings } from "./pages/Settings";
import { Statistics } from "./pages/Statistics";

export function App() {
  const session = useApi(() => apiGet<Session>("/api/session"), []);

  if (!session.data) {
    return session.error ? <ErrorState error={session.error} onRetry={session.reload} /> : <LoadingState />;
  }

  return (
    <SessionContext.Provider value={session.data}>
      <BrowserRouter basename="/v2">
        <AppShell>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/statistics" element={<Statistics />} />
            <Route path="/logs" element={<Logs />} />
            <Route path="/recordings" element={<Recordings />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AppShell>
      </BrowserRouter>
    </SessionContext.Provider>
  );
}
