import { useEffect, useState } from 'react';
import AdminApp from './apps/AdminApp';
import PlayerApp from './apps/PlayerApp';
import { ApkDownloadPage } from './components/ApkDownloadPage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { StandaloneLegalPage } from './components/StandaloneLegalPage';
import { AppPreferencesProvider } from './utils/i18n';

type LegalPageMode = 'about' | 'faq' | 'privacy' | 'terms';

function resolveRouteState(): {
  isAdmin: boolean;
  isDownload: boolean;
  legalMode: LegalPageMode | null;
} {
  if (typeof window === 'undefined') {
    return { isAdmin: false, isDownload: false, legalMode: null };
  }
  let decodedPath = window.location.pathname;
  try {
    decodedPath = decodeURIComponent(window.location.pathname);
  } catch {
    decodedPath = window.location.pathname;
  }
  const path = decodedPath.toLowerCase().trim().replace(/\/+$/, '') || '/';
  const normalized = path.replace(/\s+/g, '-').replace(/&/g, 'and');

  if (
    normalized === '/ag-battle-apk-download' ||
    normalized === '/download' ||
    normalized === '/apk' ||
    normalized === '/download-apk' ||
    normalized === '/get-app'
  ) {
    return { isAdmin: false, isDownload: true, legalMode: null };
  }
  if (normalized === '/about-us' || normalized === '/about') {
    return { isAdmin: false, isDownload: false, legalMode: 'about' };
  }
  if (normalized === '/faq' || normalized === '/faqs' || normalized === '/frequently-asked-questions') {
    return { isAdmin: false, isDownload: false, legalMode: 'faq' };
  }
  if (normalized === '/privacy-policy' || normalized === '/privacy') {
    return { isAdmin: false, isDownload: false, legalMode: 'privacy' };
  }
  if (
    normalized === '/terms-and-conditions' ||
    normalized === '/terms-and-condition' ||
    normalized === '/terms' ||
    normalized === '/trems-and-conditions' ||
    normalized === '/trems-and-condition' ||
    normalized === '/trems'
  ) {
    return { isAdmin: false, isDownload: false, legalMode: 'terms' };
  }
  return { isAdmin: path.startsWith('/admin'), isDownload: false, legalMode: null };
}

export default function App() {
  const [routeState, setRouteState] = useState(resolveRouteState);

  useEffect(() => {
    const onPopState = () => {
      setRouteState(resolveRouteState());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openAdmin = () => {
    if (typeof window !== 'undefined' && !window.location.pathname.toLowerCase().startsWith('/admin')) {
      window.history.pushState({}, '', '/admin');
    }
    setRouteState({ isAdmin: true, isDownload: false, legalMode: null });
  };

  const openPlayer = () => {
    if (typeof window !== 'undefined' && window.location.pathname.toLowerCase().startsWith('/admin')) {
      window.history.pushState({}, '', '/');
    }
    setRouteState({ isAdmin: false, isDownload: false, legalMode: null });
  };

  return (
    <AppPreferencesProvider>
      <ErrorBoundary>
        {routeState.isDownload ? (
          <ApkDownloadPage />
        ) : routeState.legalMode ? (
          <StandaloneLegalPage mode={routeState.legalMode} />
        ) : routeState.isAdmin ? (
          <AdminApp onOpenPlayer={openPlayer} />
        ) : (
          <PlayerApp onOpenAdmin={openAdmin} />
        )}
      </ErrorBoundary>
    </AppPreferencesProvider>
  );
}
