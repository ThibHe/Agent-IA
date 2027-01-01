import { lazy } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppProvider } from './context/AppContext';
import { Layout } from './components/Layout';
import NotFound from './pages/NotFound';

// Chargement différé de chaque page : l'écran d'accueil reste léger.
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Assistant = lazy(() => import('./pages/Assistant'));
const Wealth = lazy(() => import('./pages/Wealth'));
const Finary = lazy(() => import('./pages/Finary'));
const Agenda = lazy(() => import('./pages/Agenda'));
const Emails = lazy(() => import('./pages/Emails'));
const News = lazy(() => import('./pages/News'));
const Automations = lazy(() => import('./pages/Automations'));
const Documents = lazy(() => import('./pages/Documents'));
const Settings = lazy(() => import('./pages/Settings'));
const Cars = lazy(() => import('./pages/Cars'));

// Les anciennes routes (/finances, /investissements) mènent vers la sous-vue correspondante.
function LegacyWealthRedirect({ view }: { view: 'operations' | 'investissements' }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.set('vue', view);
  return <Navigate to={`/patrimoine?${params.toString()}`} replace />;
}

export default function App() {
  return (
    <AppProvider>
      <HashRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Dashboard />} />
            <Route path="assistant" element={<Assistant />} />
            <Route path="patrimoine" element={<Wealth />} />
            <Route path="finances" element={<LegacyWealthRedirect view="operations" />} />
            <Route path="investissements" element={<LegacyWealthRedirect view="investissements" />} />
            <Route path="finary" element={<Finary />} />
            <Route path="agenda" element={<Agenda />} />
            <Route path="emails" element={<Emails />} />
            <Route path="actualites" element={<News />} />
            <Route path="automatisations" element={<Automations />} />
            <Route path="documents" element={<Documents />} />
            <Route path="voitures" element={<Cars />} />
            <Route path="parametres" element={<Settings />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </HashRouter>
    </AppProvider>
  );
}
