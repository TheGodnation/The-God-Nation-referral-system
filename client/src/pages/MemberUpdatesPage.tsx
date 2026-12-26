import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { PageShell } from '../components/PageShell';
import { AppHomeTop } from '../components/member/AppHomeTop';
import { isNativeShell } from '../lib/nativeShell';
import { NotificationBell } from '../components/NotificationBell';
import { MemberNav } from '../components/member/MemberNav';
import { MemberPhotoSlider } from '../components/member/MemberPhotoSlider';
import { HomeAboutTabs } from '../components/member/HomeAboutTabs';
import { EventsCard } from '../components/member/EventsCard';
import { HeadquartersPosts } from '../components/HeadquartersPosts';
import { LiveBanner } from '../components/updates/LiveBanner';
import { UpdatesFeed } from '../components/updates/UpdatesFeed';
import { resolveWallpaperStyle } from '../lib/wallpaper';
import { usePublicSettings } from '../lib/usePublicSettings';

// The member Home page (formerly "Updates"), Facebook-style: a grey page
// with white cards that keep loading as you scroll. At the top: the member
// photo slider for discovering other members, a live banner (when the admin
// is streaming), and the central admin's posts to everyone.
export function MemberUpdatesPage() {
  const { t } = useTranslation();
  const { homeWallpaper } = usePublicSettings();
  const inApp = isNativeShell();
  // A shared post link opened by a member lands here (?open=<post id>): that post comes first, already open.
  const [params] = useSearchParams();
  const openId = params.get('open');
  return (
    <PageShell minimal header={inApp ? <AppHomeTop /> : undefined}>
      <div className="min-h-full" style={resolveWallpaperStyle(homeWallpaper?.preset ?? null, homeWallpaper?.imageUrl ?? null)}>
        <section className="mx-auto max-w-2xl pb-6 sm:px-4">
          <h1 className="sr-only">{t('memberHome.title')}</h1>
          <div className={`space-y-2 sm:mt-4 sm:space-y-4 ${inApp ? 'pt-2' : ''}`}>
            {!inApp && <HomeAboutTabs active="home" trailing={<NotificationBell />} />}
            <EventsCard />
            <MemberPhotoSlider />
            <div className="px-4 empty:hidden sm:px-0">
              <LiveBanner />
            </div>
            <HeadquartersPosts variant="feed" openId={openId} />
            {/* The members' posts: a slim title, the "What's on your heart?" bar, then the posts. */}
            <h2 className="px-4 pt-2 text-[12px] font-extrabold uppercase tracking-[0.12em] text-slate-500 sm:px-0">{t('updates.from_family')}</h2>
            <UpdatesFeed composer="launcher" linkAuthors wall />
          </div>
          <MemberNav />
        </section>
      </div>
    </PageShell>
  );
}
