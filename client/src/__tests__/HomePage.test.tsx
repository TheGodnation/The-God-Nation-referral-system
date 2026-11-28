import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../i18n';
import { HomePage } from '../pages/HomePage';

// The public front door: who we are, what we do, and how to join — with no
// trace of who referred the visitor.
describe('HomePage', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        headers: { get: () => 'application/json' },
        json: async () => ({ content: {}, youtubeUrl: 'https://youtube.com/@godnation', facebookUrl: 'https://facebook.com/godnation', supportWhatsappUrl: 'https://wa.me/237677000000' }),
      }),
    );
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await act(async () => {
      await i18n.changeLanguage('en');
    });
  });

  const show = () =>
    render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>,
    );

  it('introduces the ministry in a few short sections and points everyone to join', async () => {
    show();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('A Digital Home for Kingdom Citizens');
    expect(screen.queryByText(/More than a platform/)).not.toBeInTheDocument();
    for (const name of ['Discover The God Nation', 'Learn. Grow. Lead.', 'From Cameroon to Africa, and to the ends of the earth.']) {
      expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument();
    }
    const joins = screen.getAllByRole('link', { name: /Join the Community/ });
    expect(joins.length).toBeGreaterThanOrEqual(3);
    for (const a of joins) expect(a).toHaveAttribute('href', '/member/join');
    for (const a of screen.getAllByRole('link', { name: /Existing Members — Sign In/ })) expect(a).toHaveAttribute('href', '/member/login');
  });

  it('shows our motto right after the opening, as one statement', async () => {
    const { container } = show();
    const motto = screen.getByTestId('about-motto');
    expect(motto).toHaveTextContent('Our motto');
    expect(screen.getByTestId('about-motto-text').textContent).toBe(
      'Go into the digital media spaces where billions gather. Make disciples who make disciples, thereby taking the Gospel of the Kingdom to the ends of the earth.',
    );
    // After the hero, before "What we offer".
    const hero = container.querySelector('#top')!;
    const offer = container.querySelector('#offer')!;
    expect(hero.compareDocumentPosition(motto) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(motto.compareDocumentPosition(offer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Français' }));
    expect(await screen.findByText(/Allez dans les espaces des médias numériques/)).toBeInTheDocument();
  });

  it('shows ten "Discover The God Nation" slides after the motto, then "Learn. Grow. Lead." with the way in, in English and French', async () => {
    const { container } = show();
    const slides = screen.getByTestId('discover-slides');
    expect(slides.querySelectorAll('article')).toHaveLength(10);
    expect(screen.getByRole('heading', { level: 3, name: 'A Kingdom revival movement is emerging!' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Get Trained. Get Equipped. Get Certified.' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'You have a place. You have a role. Join the movement!' })).toBeInTheDocument();
    expect(screen.getByText('Reach. Train. Send. Multiply. Impact nations.')).toBeInTheDocument();
    // Order on the page: motto, then the slides, then straight to "Learn. Grow. Lead." ("Our Community" is gone).
    const motto = screen.getByTestId('about-motto');
    expect(motto.compareDocumentPosition(slides) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector('#community')).toBeNull();
    expect(screen.queryByText('Real people. Genuine faith. Lasting relationships.')).toBeNull();
    const leadership = container.querySelector('#leadership')!;
    expect(slides.compareDocumentPosition(leadership) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const way = within(leadership as HTMLElement).getByTestId('leadership-join');
    expect(within(way).queryByRole('link', { name: /Join the Community/ })).toBeNull(); // only sign in here
    expect(within(way).getByRole('link', { name: /Existing Members — Sign In/ })).toHaveAttribute('href', '/member/login');
    // The three small lines under the top buttons are gone, and the digital evangelism slide says "after your training".
    expect(screen.getByTestId('home-hero-photo')).toHaveAttribute('src', '/site/hero-team.jpg'); // the team photo behind the top words
    expect(screen.queryByText('Grow in Faith')).toBeNull();
    expect(screen.queryByText('Reach the World')).toBeNull();
    expect(screen.getByText('After your training, join our team using modern media to spread the Gospel and reach people online.')).toBeInTheDocument();
    // Every picture carries the "Join the Community" button, and none has a sign-in button (the last one included).
    for (const n of [1, 3, 4, 5, 6, 7, 8, 9, 11, 12]) {
      const slide = screen.getByTestId(`discover-slide-${n}`);
      expect(within(slide).getByRole('link', { name: /Join the Community/ })).toHaveAttribute('href', '/member/join');
      expect(within(slide).queryByRole('link', { name: /Sign In/ })).toBeNull();
      expect(within(slide).queryByTestId('discover-whatsapp')).toBeNull();
    }
    expect(within(screen.getByTestId('discover-slide-12')).getAllByRole('link')).toHaveLength(1); // only "Join the Community"
    // Each photograph sits on the slide whose words it shows; slides 2 and 12 stay plain and bright. No book cover.
    expect(slides.querySelectorAll('article img[src^="/site/"]')).toHaveLength(13); // 10 photos; the three whole ones twice (itself + blurred behind)
    expect(screen.getByTestId('discover-whole-12')).toHaveAttribute('src', '/site/role-online.jpg'); // "You have a role", shown whole
    // Spiritual training and Discipleship are part of the Leadership Academy slide now, with the Academy's own photo.
    expect(screen.queryByTestId('discover-slide-2')).toBeNull();
    expect(screen.queryByTestId('discover-slide-10')).toBeNull();
    const academy = screen.getByTestId('discover-slide-3');
    expect(academy).toHaveTextContent('Leadership Academy');
    expect(academy).toHaveTextContent('Join a structured learning programme featuring 16 e-books and progressive assessments');
    expect(academy).toHaveTextContent('Receive a certificate upon successful completion.');
    expect(academy).toHaveTextContent('After your training, join The God Nation team, carrying the Gospel to communities and nations through modern media.');
    expect(academy).not.toHaveTextContent('/ 10'); // no slide numbers
    expect(screen.getByTestId('discover-whole-3')).toHaveAttribute('src', '/site/discipleship-teaching.jpg'); // the teacher with his class, whole
    expect(screen.getByTestId('discover-whole-4')).toHaveAttribute('src', '/site/digital-online.jpg'); // the laptop and phone, whole
    expect(screen.getByTestId('discover-slide-7').querySelector('img[src="/site/skills-learning.jpg"]')).not.toBeNull();
    expect(screen.queryByText("Don't keep the Gospel to yourself.")).toBeNull();
    expect(screen.getByTestId('discover-slide-8').querySelector('img[src="/site/national-network.jpg"]')).not.toBeNull();
    expect(screen.getByTestId('discover-slide-9').querySelector('img[src="/site/mutual-support.jpg"]')).not.toBeNull();
    expect(slides.querySelector('img[src="/site/session-presenter.jpg"]')).toBeNull(); // the unclear photo is gone
    expect(screen.queryByTestId('discover-book')).toBeNull();
    // The first and last slide have no topic tag: no "The introduction", no "The invitation".
    expect(screen.queryByText('The introduction')).toBeNull();
    expect(screen.queryByText('The invitation')).toBeNull();
    expect(screen.queryByText('Spiritual training')).toBeNull();
    expect(screen.queryByText('Everything you need to grow and make an impact.')).toBeNull(); // the old heading above the slides is gone
    expect(screen.queryByText('What you can experience')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Français' }));
    expect(await screen.findByRole('heading', { level: 3, name: 'Un mouvement de réveil du Royaume émerge !' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Vous avez une place. Vous avez un rôle. Rejoignez le mouvement !' })).toBeInTheDocument();
  });

  it('has section links in the top bar, and is in French too', async () => {
    show();
    expect(screen.getByRole('link', { name: 'What We Offer' })).toHaveAttribute('href', '#offer');
    expect(screen.queryByRole('link', { name: 'Our Vision' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Global Mission' })).toHaveAttribute('href', '#mission');
    fireEvent.click(screen.getByRole('button', { name: 'Français' }));
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('citoyens du Royaume');
    expect(screen.getAllByRole('link', { name: /Rejoindre la communauté/ }).length).toBeGreaterThanOrEqual(3);
  });

  it('shows the social links the admin has set, except YouTube', async () => {
    show();
    expect(await screen.findByRole('link', { name: /Facebook page/ })).toHaveAttribute('href', 'https://facebook.com/godnation');
    expect(screen.getByTestId('home-social-facebook')).toHaveTextContent('Posts, live sessions and news');
    expect(screen.getByText('Join us wherever you are')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /YouTube/ })).toBeNull();
    // The round WhatsApp contact button, with a first message ready.
    expect(screen.getByTestId('whatsapp-contact')).toHaveAttribute('href', 'https://wa.me/237677000000?text=Hello%2C+I+would+like+to+know+more+about+The+God+Nation.');
  });

  it('has an About section that opens the website in the visitor’s language, with the other language one tap away', async () => {
    show();
    const about = screen.getByTestId('home-about');
    expect(within(about).getByRole('heading', { name: 'About The God Nation' })).toBeInTheDocument();
    expect(screen.getByTestId('home-about-who')).toHaveAttribute('href', '/en/about/');
    expect(screen.getByTestId('home-about-knowledge')).toHaveAttribute('href', '/en/knowledge/');
    expect(screen.getByTestId('home-about-books')).toHaveAttribute('href', '/en/knowledge/books-publications/');
    expect(screen.getByTestId('home-about-contact')).toHaveAttribute('href', '/en/contact/');
    expect(screen.getByTestId('home-about-other-language')).toHaveAttribute('href', '/fr/');
    fireEvent.click(screen.getByRole('button', { name: 'Français' }));
    expect(await screen.findByRole('heading', { name: 'À propos de The God Nation' })).toBeInTheDocument();
    expect(screen.getByTestId('home-about-who')).toHaveAttribute('href', '/fr/a-propos/');
    expect(screen.getByTestId('home-about-other-language')).toHaveAttribute('href', '/en/');
  });

  it('never shows referral or commission details', () => {
    show();
    expect(screen.queryByText(/500 FCFA/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/commission/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/invited by/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/referred by/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/are you born again/i)).not.toBeInTheDocument();
  });
});
