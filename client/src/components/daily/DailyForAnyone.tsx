import type { ReactNode } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { useMemberAuth } from '../../lib/MemberAuthContext';
import { isNativeShell } from '../../lib/nativeShell';
import { RequireMember } from '../RequireMember';

// The address of a day inside the app is often copied from the browser and sent on WhatsApp. Whoever opens it without being
// signed in reads the teaching on its public page, instead of being asked to sign in or register first.
export function DailyForAnyone({ children }: { children: ReactNode }) {
  const { id = '' } = useParams();
  const { member, loading } = useMemberAuth();
  const { search, hash } = useLocation();
  if (!loading && !member && !isNativeShell()) return <Navigate to={`/daily/${encodeURIComponent(id)}${search}${hash}`} replace />;
  return <RequireMember>{children}</RequireMember>;
}
