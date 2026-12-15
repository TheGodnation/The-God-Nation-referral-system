import { Navigate, useParams } from 'react-router-dom';

// The short addresses used in WhatsApp messages (see server app.ts): the server moves a first-time visitor on; this does the same
// inside the app for a phone that already has it installed (its saved shell would otherwise answer these addresses).
export function ShortLinkRedirect({ lang, to }: { lang: 'fr' | 'en'; to?: string }) {
  const { key } = useParams();
  if (to) return <Navigate to={to} replace />;
  const ok = key && /^[A-Za-z0-9_-]{8,100}$/.test(key);
  return <Navigate to={ok ? `/member/join?g=${encodeURIComponent(key!)}&lang=${lang}` : `/member/join?lang=${lang}`} replace />;
}
