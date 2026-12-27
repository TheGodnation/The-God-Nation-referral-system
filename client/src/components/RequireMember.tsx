import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { signedOutPath } from '../lib/nativeShell';
import { CommentOutboxSender } from './member/CommentOutboxSender';
import { PresencePing } from './member/PresencePing';
import { NativeSessionHandOver } from './member/NativeSessionHandOver';
import { ConnectionBar } from './member/ConnectionBar';
import { OfflinePrefetch } from './member/OfflinePrefetch';
import { NotificationsAskScreen } from './member/NotificationsAskScreen';
import { WelcomeBackBanner } from './member/WelcomeBackBanner';
import { HideAppChats } from './member/NativePages';
import { AcceptTermsScreen } from './member/AcceptTermsScreen';

// Phase 3C equivalent of ProtectedRoute/RequireAuth, but for the entirely
// separate member session — never checks or interacts with the Admin/
// Leader AuthContext.
export function RequireMember({ children }: { children: ReactNode }) {
  const { member, loading } = useMemberAuth();
  const location = useLocation();

  if (loading) {
    return <div className="flex min-h-screen items-center justify-center text-slate-500">Loading…</div>;
  }

  if (!member) return <Navigate to={signedOutPath()} replace />;

  // A new member must finish the details form (name + location) before
  // entering the community — that's also when they are placed in a group.
  if (member.profileComplete === false && location.pathname !== '/member/complete-profile') {
    return <Navigate to="/member/complete-profile" replace />;
  }

  // Someone who has not yet accepted the current Terms of Use and Privacy Policy is asked once,
  // before anything else opens (missing, e.g. offline from a saved copy, never blocks).
  if (member.termsAccepted === false && location.pathname !== '/member/complete-profile') {
    return (
      <>
        <HideAppChats />
        <AcceptTermsScreen />
      </>
    );
  }

  return (
    <>
      {children}
      <NativeSessionHandOver />
      <PresencePing />
      <CommentOutboxSender />
      <ConnectionBar />
      <OfflinePrefetch />
      {/* A few seconds after the member is inside the community: the full-screen request to turn on notifications. */}
      <NotificationsAskScreen />
      <WelcomeBackBanner />
    </>
  );
}
