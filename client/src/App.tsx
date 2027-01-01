import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { HomePage } from './pages/HomePage';
import { JoinPage } from './pages/JoinPage';
import { NativePages } from './components/member/NativePages';
import { LandingVisitTracker } from './components/LandingVisitTracker';
import { AdsConsentBanner } from './components/AdsConsentBanner';
import { InAppBrowserBar } from './components/InAppBrowserBar';
import { ProtectedRoute, RequireAuth } from './components/ProtectedRoute';
import { FounderDropCard } from './components/FounderDropCard';
import { RequireMember } from './components/RequireMember';
import { DailyForAnyone } from './components/daily/DailyForAnyone';
import { AuthProvider } from './lib/AuthContext';
import { StoreHidden } from './components/StoreHidden';
import { MemberAuthProvider } from './lib/MemberAuthContext';
import { waitForReload } from './lib/waitForReload';

// The public referral funnel above (Home -> Join -> Register, the latter a
// 3-screen wizard that signs the visitor straight into the member app) is
// what the vast majority of visitors — people tapping a leader's referral
// link — actually use, so it stays in the main bundle for zero extra
// round trips. Everything below is lazy-loaded: Leader and Admin accounts
// are a small fraction of visitors, and the Admin dashboard alone is the
// single largest page in the app. Splitting these out means a referral
// visitor on a slow connection never downloads code for pages they'll
// never see.
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => (m ? { default: m.LoginPage } : waitForReload())));
const SharePage = lazy(() => import('./pages/SharePage').then((m) => (m ? { default: m.SharePage } : waitForReload())));
const LeaderDashboardPage = lazy(() =>
  import('./pages/LeaderDashboardPage').then((m) => (m ? { default: m.LeaderDashboardPage } : waitForReload())),
);
const AdminDashboardPage = lazy(() =>
  import('./pages/AdminDashboardPage').then((m) => (m ? { default: m.AdminDashboardPage } : waitForReload())),
);
const ChangePasswordPage = lazy(() =>
  import('./pages/ChangePasswordPage').then((m) => (m ? { default: m.ChangePasswordPage } : waitForReload())),
);
const LeaderSetupPage = lazy(() =>
  import('./pages/LeaderSetupPage').then((m) => (m ? { default: m.LeaderSetupPage } : waitForReload())),
);
const ForgotPasswordPage = lazy(() =>
  import('./pages/ForgotPasswordPage').then((m) => (m ? { default: m.ForgotPasswordPage } : waitForReload())),
);
const ResetPasswordPage = lazy(() =>
  import('./pages/ResetPasswordPage').then((m) => (m ? { default: m.ResetPasswordPage } : waitForReload())),
);
const ContentPageView = lazy(() =>
  import('./pages/ContentPageView').then((m) => (m ? { default: m.ContentPageView } : waitForReload())),
);
const TeachingsPage = lazy(() =>
  import('./pages/ContentListPage').then((m) => (m ? { default: () => <m.ContentListPage type="TEACHING" /> } : waitForReload())),
);
const AnnouncementsPage = lazy(() =>
  import('./pages/ContentListPage').then((m) => (m ? { default: () => <m.ContentListPage type="ANNOUNCEMENT" /> } : waitForReload())),
);
const ContactPage = lazy(() => import('./pages/ContactPage').then((m) => (m ? { default: m.ContactPage } : waitForReload())));
const MemberLoginPage = lazy(() => import('./pages/MemberLoginPage').then((m) => (m ? { default: m.MemberLoginPage } : waitForReload())));
const MemberLoginConfirmPage = lazy(() =>
  import('./pages/MemberLoginConfirmPage').then((m) => (m ? { default: m.MemberLoginConfirmPage } : waitForReload())),
);
import { ShortLinkRedirect } from './components/ShortLinkRedirect';
const MemberAppWelcomePage = lazy(() => import('./pages/MemberAppWelcomePage').then((m) => (m ? { default: m.MemberAppWelcomePage } : waitForReload())));
const MemberAppSignInPage = lazy(() => import('./pages/MemberAppSignInPage').then((m) => (m ? { default: m.MemberAppSignInPage } : waitForReload())));
const MemberSignupPage = lazy(() => import('./pages/MemberSignupPage').then((m) => (m ? { default: m.MemberSignupPage } : waitForReload())));
const MemberCompleteProfilePage = lazy(() =>
  import('./pages/MemberCompleteProfilePage').then((m) => (m ? { default: m.MemberCompleteProfilePage } : waitForReload())),
);
const MemberPeoplePage = lazy(() => import('./pages/MemberPeoplePage').then((m) => (m ? { default: m.MemberPeoplePage } : waitForReload())));
const MemberPersonPage = lazy(() => import('./pages/MemberPersonPage').then((m) => (m ? { default: m.MemberPersonPage } : waitForReload())));
const MemberRepresentativesPage = lazy(() => import('./pages/MemberRepresentativesPage').then((m) => (m ? { default: m.MemberRepresentativesPage } : waitForReload())));
const MemberRepresentPage = lazy(() => import('./pages/MemberRepresentPage').then((m) => (m ? { default: m.MemberRepresentPage } : waitForReload())));
const MemberLeadershipPage = lazy(() => import('./pages/MemberLeadershipPage').then((m) => (m ? { default: m.MemberLeadershipPage } : waitForReload())));
const MyLeadershipDashboardPage = lazy(() => import('./pages/MyLeadershipDashboardPage').then((m) => (m ? { default: m.MyLeadershipDashboardPage } : waitForReload())));
const MemberReferralsPage = lazy(() => import('./pages/MemberReferralsPage').then((m) => (m ? { default: m.MemberReferralsPage } : waitForReload())));
const MemberPrayerPage = lazy(() => import('./pages/MemberPrayerPage').then((m) => (m ? { default: m.MemberPrayerPage } : waitForReload())));
const MemberChatsPage = lazy(() => import('./pages/MemberChatsPage').then((m) => (m ? { default: m.MemberChatsPage } : waitForReload())));
const MemberPrivateChatPage = lazy(() => import('./pages/MemberPrivateChatPage').then((m) => (m ? { default: m.MemberPrivateChatPage } : waitForReload())));
const MemberGroupInfoPage = lazy(() => import('./pages/MemberGroupInfoPage').then((m) => (m ? { default: m.MemberGroupInfoPage } : waitForReload())));
const MemberLiveEventPage = lazy(() => import('./pages/MemberLiveEventPage').then((m) => (m ? { default: m.MemberLiveEventPage } : waitForReload())));
const MemberGroupChatPage = lazy(() => import('./pages/MemberGroupChatPage').then((m) => (m ? { default: m.MemberGroupChatPage } : waitForReload())));
const MemberLearnPage = lazy(() => import('./pages/MemberLearnPage').then((m) => (m ? { default: m.MemberLearnPage } : waitForReload())));
const MemberReaderPage = lazy(() => import('./pages/MemberReaderPage').then((m) => (m ? { default: m.MemberReaderPage } : waitForReload())));
const MemberPinnedPage = lazy(() => import('./pages/MemberPinnedPage').then((m) => (m ? { default: m.MemberPinnedPage } : waitForReload())));
const StartPage = lazy(() => import('./pages/StartPage').then((m) => (m ? { default: m.StartPage } : waitForReload())));
const MemberRoomPage = lazy(() => import('./pages/MemberRoomPage').then((m) => (m ? { default: m.MemberRoomPage } : waitForReload())));
const MemberScriptureGuidePage = lazy(() => import('./pages/MemberScriptureGuidePage').then((m) => (m ? { default: m.MemberScriptureGuidePage } : waitForReload())));
const MemberScriptureProgramPage = lazy(() => import('./pages/MemberScriptureProgramPage').then((m) => (m ? { default: m.MemberScriptureProgramPage } : waitForReload())));
const MemberScriptureQuizPage = lazy(() => import('./pages/MemberScriptureQuizPage').then((m) => (m ? { default: m.MemberScriptureQuizPage } : waitForReload())));
const MemberTeachingPage = lazy(() => import('./pages/MemberTeachingPage').then((m) => (m ? { default: m.MemberTeachingPage } : waitForReload())));
const SharedPostPage = lazy(() => import('./pages/SharedPostPage').then((m) => (m ? { default: m.SharedPostPage } : waitForReload())));
const DailySharePage = lazy(() => import('./pages/DailySharePage').then((m) => (m ? { default: m.DailySharePage } : waitForReload())));
const GivePage = lazy(() => import('./pages/GivePage').then((m) => (m ? { default: m.GivePage } : waitForReload())));
const MemberGiftOrderPage = lazy(() => import('./pages/MemberGiftOrderPage').then((m) => (m ? { default: m.MemberGiftOrderPage } : waitForReload())));
const MemberGiftDeskPage = lazy(() => import('./pages/MemberGiftOrderPage').then((m) => (m ? { default: m.MemberGiftDeskPage } : waitForReload())));
const MemberContactMessagesPage = lazy(() => import('./pages/MemberContactMessagesPage').then((m) => (m ? { default: m.MemberContactMessagesPage } : waitForReload())));
const CelebrationPage = lazy(() => import('./pages/CelebrationPage').then((m) => (m ? { default: m.CelebrationPage } : waitForReload())));
const MemberMyTeachingPage = lazy(() => import('./pages/MemberMyTeachingPage').then((m) => (m ? { default: m.MemberMyTeachingPage } : waitForReload())));
const MemberTeachingComposePage = lazy(() => import('./pages/MemberTeachingComposePage').then((m) => (m ? { default: m.MemberTeachingComposePage } : waitForReload())));
const MemberPasswordHelpPage = lazy(() => import('./pages/MemberPasswordHelpPage').then((m) => (m ? { default: m.MemberPasswordHelpPage } : waitForReload())));
const GatheringSharePage = lazy(() => import('./pages/GatheringSharePage').then((m) => (m ? { default: m.GatheringSharePage } : waitForReload())));
const KingsTokensInfoPage = lazy(() => import('./pages/KingsTokensInfoPage').then((m) => (m ? { default: m.KingsTokensInfoPage } : waitForReload())));
const PrivacyPage = lazy(() => import('./pages/PrivacyPage').then((m) => (m ? { default: m.PrivacyPage } : waitForReload())));
const TermsPage = lazy(() => import('./pages/TermsPage').then((m) => (m ? { default: m.TermsPage } : waitForReload())));
const ChildSafetyPage = lazy(() => import('./pages/ChildSafetyPage').then((m) => (m ? { default: m.ChildSafetyPage } : waitForReload())));
const PrivacyAppPage = lazy(() => import('./pages/PrivacyAppPage').then((m) => (m ? { default: m.PrivacyAppPage } : waitForReload())));
const DeleteAccountPage = lazy(() => import('./pages/DeleteAccountPage').then((m) => (m ? { default: m.DeleteAccountPage } : waitForReload())));
const MemberDeleteAccountPage = lazy(() => import('./pages/MemberDeleteAccountPage').then((m) => (m ? { default: m.MemberDeleteAccountPage } : waitForReload())));
const MemberDownloadsPage = lazy(() => import('./pages/MemberDownloadsPage').then((m) => (m ? { default: m.MemberDownloadsPage } : waitForReload())));
const MemberFaithPage = lazy(() => import('./pages/MemberFaithPage').then((m) => (m ? { default: m.MemberFaithPage } : waitForReload())));
const MemberSchoolPage = lazy(() => import('./pages/MemberSchoolPage').then((m) => (m ? { default: m.MemberSchoolPage } : waitForReload())));
const MemberSchoolBookPage = lazy(() => import('./pages/MemberSchoolBookPage').then((m) => (m ? { default: m.MemberSchoolBookPage } : waitForReload())));
const MemberPaymentOrderPage = lazy(() => import('./pages/MemberPaymentOrderPage').then((m) => (m ? { default: m.MemberPaymentOrderPage } : waitForReload())));
const MemberPaymentDeskPage = lazy(() => import('./pages/MemberPaymentDeskPage').then((m) => (m ? { default: m.MemberPaymentDeskPage } : waitForReload())));
const MemberTeachingGuidePage = lazy(() => import('./pages/MemberTeachingGuidePage').then((m) => (m ? { default: m.MemberTeachingGuidePage } : waitForReload())));
const MemberTokenRankingPage = lazy(() => import('./pages/MemberTokenRankingPage').then((m) => (m ? { default: m.MemberTokenRankingPage } : waitForReload())));
const MemberTokensPage = lazy(() => import('./pages/MemberTokensPage').then((m) => (m ? { default: m.MemberTokensPage } : waitForReload())));
const MemberClinicPage = lazy(() => import('./pages/MemberClinicPage').then((m) => (m ? { default: m.MemberClinicPage } : waitForReload())));
const MemberDailyReadingPage = lazy(() => import('./pages/MemberDailyReadingPage').then((m) => (m ? { default: m.MemberDailyReadingPage } : waitForReload())));
const MemberDailyReadingsPage = lazy(() => import('./pages/MemberDailyReadingPage').then((m) => (m ? { default: m.MemberDailyReadingsPage } : waitForReload())));
const MemberGivePage = lazy(() => import('./pages/MemberGivePage').then((m) => (m ? { default: m.MemberGivePage } : waitForReload())));
const MemberEarningsPage = lazy(() => import('./pages/MemberEarningsPage').then((m) => (m ? { default: m.MemberEarningsPage } : waitForReload())));
const MemberEventsPage = lazy(() => import('./pages/MemberEventsPage').then((m) => (m ? { default: m.MemberEventsPage } : waitForReload())));
const MemberEventPage = lazy(() => import('./pages/MemberEventPage').then((m) => (m ? { default: m.MemberEventPage } : waitForReload())));
const MemberJoinGroupPage = lazy(() => import('./pages/MemberJoinGroupPage').then((m) => (m ? { default: m.MemberJoinGroupPage } : waitForReload())));
const MemberAboutPage = lazy(() => import('./pages/MemberAboutPage').then((m) => (m ? { default: m.MemberAboutPage } : waitForReload())));
const MemberUpdatesPage = lazy(() => import('./pages/MemberUpdatesPage').then((m) => (m ? { default: m.MemberUpdatesPage } : waitForReload())));
const MemberMePage = lazy(() => import('./pages/MemberMePage').then((m) => (m ? { default: m.MemberMePage } : waitForReload())));
const MemberEditProfilePage = lazy(() => import('./pages/MemberEditProfilePage').then((m) => (m ? { default: m.MemberEditProfilePage } : waitForReload())));
const MemberAssessmentPage = lazy(() =>
  import('./pages/MemberAssessmentPage').then((m) => (m ? { default: m.MemberAssessmentPage } : waitForReload())),
);

function RouteFallback() {
  const { t } = useTranslation();
  return <div className="px-4 py-24 text-center text-slate-400" data-route-loading>{t('common.loading')}</div>;
}

export default function App() {
  return (
    <AuthProvider>
      <MemberAuthProvider>
        <LandingVisitTracker />
        <NativePages />
        <AdsConsentBanner />
        <InAppBrowserBar />
        <FounderDropCard />
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/join" element={<JoinPage />} />
            {/* Share-into-app: opened from the phone's Share menu (see public/sw.js). */}
            <Route path="/share" element={<SharePage />} />
            <Route path="/welcome" element={<JoinPage />} />
            <Route path="/register" element={<Navigate to="/member/join" replace />} />
            {/* The short giving link printed in the Dominion Clinic book: the giving page (step 5 makes it open to visitors too). */}
            <Route path="/give" element={<StoreHidden><GivePage /></StoreHidden>} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/leader/setup" element={<LeaderSetupPage />} />
            <Route path="/page/:slug" element={<ContentPageView />} />
            <Route path="/teachings" element={<TeachingsPage />} />
            <Route path="/announcements" element={<AnnouncementsPage />} />
            {/* The page the ads lead to. */}
            <Route path="/start" element={<StartPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/privacy-app" element={<PrivacyAppPage />} />
            <Route path="/child-safety" element={<ChildSafetyPage />} />
            <Route path="/kings-tokens" element={<StoreHidden><KingsTokensInfoPage /></StoreHidden>} />
            <Route path="/g/:id" element={<GatheringSharePage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/congratulations" element={<CelebrationPage />} />
            <Route path="/news/:kind/:id" element={<SharedPostPage />} />
            <Route path="/daily/:id" element={<DailySharePage />} />
            <Route path="/delete-account" element={<DeleteAccountPage />} />
            <Route path="/member/login" element={<MemberLoginPage />} />
            <Route path="/member/app-sign-in" element={<MemberAppSignInPage />} />
            <Route path="/member/login/confirm" element={<MemberLoginConfirmPage />} />
            <Route path="/member/password-help" element={<MemberPasswordHelpPage />} />
            <Route path="/member/join" element={<MemberSignupPage />} />
            {/* The phone app's first screen for a newcomer. */}
            <Route path="/member/hello" element={<MemberAppWelcomePage />} />
            <Route path="/f/:key" element={<ShortLinkRedirect lang="fr" />} />
            <Route path="/j/:key" element={<ShortLinkRedirect lang="en" />} />
            <Route path="/inscription" element={<ShortLinkRedirect lang="fr" to="/member/join?lang=fr" />} />
            <Route path="/bienvenue" element={<ShortLinkRedirect lang="fr" to="/member/welcome?lang=fr" />} />
            <Route
              path="/member/complete-profile"
              element={
                <RequireMember>
                  <MemberCompleteProfilePage />
                </RequireMember>
              }
            />
            <Route
              path="/change-password"
              element={
                <RequireAuth>
                  <ChangePasswordPage />
                </RequireAuth>
              }
            />
            <Route
              path="/leader/dashboard"
              element={
                <ProtectedRoute role="LEADER">
                  <LeaderDashboardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/dashboard"
              element={
                <ProtectedRoute role="ADMIN">
                  <AdminDashboardPage />
                </ProtectedRoute>
              }
            />
            {/* Member app tabs: Chats · Updates · Learn · People · Me. The old
                dashboard address now opens Chats. */}
            <Route path="/member/dashboard" element={<Navigate to="/member/chats" replace />} />
            <Route
              path="/member/chats"
              element={
                <RequireMember>
                  <MemberChatsPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/chats/private/:conversationId"
              element={
                <RequireMember>
                  <MemberPrivateChatPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/chats/group/:communityId/info"
              element={
                <RequireMember>
                  <MemberGroupInfoPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/chats/group/:communityId/teaching/new"
              element={
                <RequireMember>
                  <MemberTeachingComposePage />
                </RequireMember>
              }
            />
            <Route
              path="/member/scripture-program"
              element={
                <RequireMember>
                  <MemberScriptureProgramPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/scripture-guide/:turnId"
              element={
                <RequireMember>
                  <MemberScriptureGuidePage />
                </RequireMember>
              }
            />
            <Route
              path="/member/scripture/:turnId"
              element={
                <RequireMember>
                  <MemberScriptureQuizPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/room/:eventId"
              element={
                <RequireMember>
                  <MemberRoomPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/teachings/:id"
              element={
                <RequireMember>
                  <MemberTeachingPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/chats/group/:communityId/pinned/:messageId?"
              element={
                <RequireMember>
                  <MemberPinnedPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/live/:eventId"
              element={
                <RequireMember>
                  <MemberLiveEventPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/chats/group/:communityId"
              element={
                <RequireMember>
                  <MemberGroupChatPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/me"
              element={
                <RequireMember>
                  <MemberMePage />
                </RequireMember>
              }
            />
            <Route
              path="/member/me/edit"
              element={
                <RequireMember>
                  <MemberEditProfilePage />
                </RequireMember>
              }
            />
            <Route
              path="/member/people"
              element={
                <RequireMember>
                  <MemberPeoplePage />
                </RequireMember>
              }
            />
            <Route
              path="/member/people/:personId"
              element={
                <RequireMember>
                  <MemberPersonPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/representatives"
              element={
                <RequireMember>
                  <MemberRepresentativesPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/represent"
              element={
                <RequireMember>
                  <MemberRepresentPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/leadership"
              element={
                <RequireMember>
                  <MemberLeadershipPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/leadership-dashboard"
              element={
                <RequireMember>
                  <MyLeadershipDashboardPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/referrals"
              element={
                <RequireMember>
                  <MemberReferralsPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/prayer"
              element={
                <RequireMember>
                  <MemberPrayerPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/learn"
              element={
                <RequireMember>
                  <MemberLearnPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/faith/:personId"
              element={
                <RequireMember>
                  <MemberFaithPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/school"
              element={
                <RequireMember>
                  <MemberSchoolPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/school/:bookId"
              element={
                <RequireMember>
                  <MemberSchoolBookPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/delete-account"
              element={
                <RequireMember>
                  <MemberDeleteAccountPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/downloads"
              element={
                <RequireMember>
                  <MemberDownloadsPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/my-teaching/guide"
              element={
                <RequireMember>
                  <MemberTeachingGuidePage />
                </RequireMember>
              }
            />
            <Route
              path="/member/my-teaching"
              element={
                <RequireMember>
                  <MemberMyTeachingPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/read/:bookId"
              element={
                <RequireMember>
                  <MemberReaderPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/payment-orders/:id"
              element={
                <RequireMember>
                  <StoreHidden>
                    <MemberPaymentOrderPage />
                  </StoreHidden>
                </RequireMember>
              }
            />
            <Route
              path="/member/payment-desk"
              element={
                <RequireMember>
                  <StoreHidden>
                    <MemberPaymentDeskPage />
                  </StoreHidden>
                </RequireMember>
              }
            />
            <Route
              path="/member/tokens/ranking"
              element={
                <RequireMember>
                  <MemberTokenRankingPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/tokens"
              element={
                <RequireMember>
                  <MemberTokensPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/daily"
              element={
                <RequireMember>
                  <MemberDailyReadingsPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/daily/:id"
              element={
                <DailyForAnyone>
                  <MemberDailyReadingPage />
                </DailyForAnyone>
              }
            />
            <Route
              path="/member/clinic"
              element={
                <RequireMember>
                  <MemberClinicPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/gift-orders/:id"
              element={
                <RequireMember>
                  <StoreHidden>
                    <MemberGiftOrderPage />
                  </StoreHidden>
                </RequireMember>
              }
            />
            <Route
              path="/member/contact-messages"
              element={
                <RequireMember>
                  <MemberContactMessagesPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/gift-desk"
              element={
                <RequireMember>
                  <StoreHidden>
                    <MemberGiftDeskPage />
                  </StoreHidden>
                </RequireMember>
              }
            />
            <Route
              path="/member/give"
              element={
                <RequireMember>
                  <StoreHidden>
                    <MemberGivePage />
                  </StoreHidden>
                </RequireMember>
              }
            />
            <Route
              path="/member/earnings"
              element={
                <RequireMember>
                  <StoreHidden>
                    <MemberEarningsPage />
                  </StoreHidden>
                </RequireMember>
              }
            />
            <Route
              path="/member/events"
              element={
                <RequireMember>
                  <MemberEventsPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/events/:id"
              element={
                <RequireMember>
                  <MemberEventPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/welcome-group"
              element={
                <RequireMember>
                  <MemberJoinGroupPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/welcome"
              element={
                <RequireMember>
                  <MemberJoinGroupPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/about"
              element={
                <RequireMember>
                  <MemberAboutPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/updates"
              element={
                <RequireMember>
                  <MemberUpdatesPage />
                </RequireMember>
              }
            />
            <Route
              path="/member/assessments/:id"
              element={
                <RequireMember>
                  <MemberAssessmentPage />
                </RequireMember>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </MemberAuthProvider>
    </AuthProvider>
  );
}
