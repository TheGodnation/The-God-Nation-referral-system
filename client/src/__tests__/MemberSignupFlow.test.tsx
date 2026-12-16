import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { MemberSignupPage } from '../pages/MemberSignupPage';
import { MemberCompleteProfilePage } from '../pages/MemberCompleteProfilePage';
import { RequireMember } from '../components/RequireMember';
import { MemberAuthProvider } from '../lib/MemberAuthContext';
import i18n from '../i18n';

// New member sign-up: step 1 (email + phone) and step 2 (details form),
// plus the redirect that sends a new member to step 2 before anything else.
const calls: { url: string; method: string; body: any }[] = [];

function mockFetchByUrl(responses: Record<string, { status: number; body: unknown }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body as string) : undefined });
      const match = Object.keys(responses).find((key) => url.includes(key));
      const res = match ? responses[match] : { status: 404, body: { error: 'not found' } };
      return Promise.resolve({
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        headers: { get: () => 'application/json' },
        json: async () => res.body,
      });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
  i18n.changeLanguage('en');
});

const NEW_MEMBER = {
  name: 'new@example.com',
  email: 'new@example.com',
  preferredLanguage: 'en',
  locationCountry: null,
  locationCity: null,
  locationArea: null,
  profileComplete: false,
};

describe('MemberSignupPage', () => {
  it('sends email, phone and a password, then tells the visitor to check their email', async () => {
    mockFetchByUrl({ '/api/member/auth/signup': { status: 200, body: { message: 'ok' } } });
    render(
      <MemoryRouter>
        <MemberSignupPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText('Phone number (WhatsApp)'), { target: { value: '+237670000001' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Testpass123' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /accept the Terms of Use/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /18 years old or older/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Join now' }));

    await waitFor(() => expect(screen.getByText('Check your email')).toBeInTheDocument());
    const post = calls.find((c) => c.url.includes('/api/member/auth/signup'));
    expect(post?.body).toEqual({ email: 'ada@example.com', whatsapp: '+237670000001', password: 'Testpass123', language: 'en', consentWhatsapp: false, acceptTerms: true });
  });

  it('reminds the visitor to check their email address, and does not send an address that is not written correctly', async () => {
    mockFetchByUrl({ '/api/member/auth/signup': { status: 200, body: { message: 'ok' } } });
    render(
      <MemoryRouter>
        <MemberSignupPage />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('signup-email-check')).toHaveTextContent('Check your email address very well: it is how we reach you.');
    expect(screen.getByTestId('signup-email-check')).not.toHaveTextContent('leaders');
    fireEvent.change(screen.getByLabelText('Phone number (WhatsApp)'), { target: { value: '+237670000001' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Testpass123' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /accept the Terms of Use/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /18 years old or older/ }));
    for (const bad of ['ada@gmail', 'ada@gmail..com', 'ada.@gmail.com', 'ada gmail.com', 'ada@gmail.c']) {
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: bad } });
      fireEvent.click(screen.getByRole('button', { name: 'Join now' }));
      expect(await screen.findByRole('alert'), bad).toHaveTextContent('write your email address correctly');
    }
    expect(calls.some((c) => c.url.includes('/api/member/auth/signup'))).toBe(false);
  });

  it('will not sign up until the person confirms they are 18 or older (the box starts unticked)', async () => {
    mockFetchByUrl({ '/api/member/auth/signup': { status: 200, body: { message: 'ok' } } });
    render(
      <MemoryRouter>
        <MemberSignupPage />
      </MemoryRouter>,
    );
    const age = screen.getByRole('checkbox', { name: /18 years old or older/ });
    expect(age).not.toBeChecked();
    expect(screen.getByTestId('signup-age')).toHaveTextContent('I am 18 years old or older.');
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText('Phone number (WhatsApp)'), { target: { value: '+237670000001' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Testpass123' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /accept the Terms of Use/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Join now' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Please tick the box to confirm that you are 18 or older.'));
    expect(calls.some((c) => c.url.includes('/api/member/auth/signup'))).toBe(false);
    fireEvent.click(age);
    fireEvent.click(screen.getByRole('button', { name: 'Join now' }));
    await waitFor(() => expect(calls.some((c) => c.url.includes('/api/member/auth/signup'))).toBe(true));
  });

  it('through the private guided link (?g=…) the key is sent and, when the server signs the person in, no code is asked for: they go straight on', async () => {
    mockFetchByUrl({
      '/api/member/auth/signup': { status: 200, body: { member: { ...NEW_MEMBER } } },
      '/api/member/auth/me': { status: 200, body: { member: { ...NEW_MEMBER } } },
    });
    render(
      <MemoryRouter initialEntries={['/member/join?g=guide-key-abcdef123456']}>
        <MemberAuthProvider>
          <Routes>
            <Route path="/member/join" element={<MemberSignupPage />} />
            <Route path="/member/chats" element={<p>Inside the app</p>} />
          </Routes>
        </MemberAuthProvider>
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText('Phone number (WhatsApp)'), { target: { value: '+237670000001' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Testpass123' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /accept the Terms of Use/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /18 years old or older/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Join now' }));
    await waitFor(() => expect(screen.getByText('Inside the app')).toBeInTheDocument());
    expect(calls.find((c) => c.url.includes('/api/member/auth/signup'))?.body.guidedKey).toBe('guide-key-abcdef123456');
    expect(screen.queryByText('Check your email')).toBeNull();
    sessionStorage.removeItem('godnation:guided');
  });

  it('without the key nothing extra is sent (the public sign-up keeps the code)', async () => {
    sessionStorage.removeItem('godnation:guided');
    mockFetchByUrl({ '/api/member/auth/signup': { status: 200, body: { message: 'ok' } } });
    render(
      <MemoryRouter>
        <MemberSignupPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText('Phone number (WhatsApp)'), { target: { value: '+237670000001' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Testpass123' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /accept the Terms of Use/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /18 years old or older/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Join now' }));
    await waitFor(() => expect(screen.getByText('Check your email')).toBeInTheDocument());
    expect(calls.find((c) => c.url.includes('/api/member/auth/signup'))?.body).not.toHaveProperty('guidedKey');
  });

  it('will not sign up until the Terms of Use and Privacy Policy are accepted (the box starts unticked, with both links)', async () => {
    mockFetchByUrl({ '/api/member/auth/signup': { status: 200, body: { message: 'ok' } } });
    render(
      <MemoryRouter>
        <MemberSignupPage />
      </MemoryRouter>,
    );
    const box = screen.getByRole('checkbox', { name: /accept the Terms of Use/ });
    expect(box).not.toBeChecked();
    const termsBox = screen.getByTestId('signup-terms');
    expect(within(termsBox).getByRole('link', { name: 'Terms of Use' })).toHaveAttribute('href', '/terms');
    expect(within(termsBox).getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText('Phone number (WhatsApp)'), { target: { value: '+237670000001' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Testpass123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join now' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Please tick the box to accept the Terms of Use and the Privacy Policy.'));
    expect(calls.some((c) => c.url.includes('/api/member/auth/signup'))).toBe(false);
  });

  it('shows a clear message for an invalid phone number', async () => {
    mockFetchByUrl({ '/api/member/auth/signup': { status: 400, body: { error: 'x', code: 'INVALID_PHONE' } } });
    render(
      <MemoryRouter>
        <MemberSignupPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText('Phone number (WhatsApp)'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Testpass123' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /accept the Terms of Use/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /18 years old or older/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Join now' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Please enter a valid phone number.'),
    );
  });

  it('requires a password of at least 8 characters before submitting', async () => {
    mockFetchByUrl({ '/api/member/auth/signup': { status: 200, body: { message: 'ok' } } });
    render(
      <MemoryRouter>
        <MemberSignupPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText('Phone number (WhatsApp)'), { target: { value: '+237670000001' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /accept the Terms of Use/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /18 years old or older/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Join now' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Please choose a password with at least 8 characters.'),
    );
    expect(calls.some((c) => c.url.includes('/api/member/auth/signup'))).toBe(false);
  });
});

describe('RequireMember — new members fill in details first', () => {
  it('redirects a member with an incomplete profile to the details form', async () => {
    mockFetchByUrl({ '/api/member/auth/me': { status: 200, body: { member: NEW_MEMBER } } });
    render(
      <MemoryRouter initialEntries={['/member/dashboard']}>
        <MemberAuthProvider>
          <Routes>
            <Route path="/member/dashboard" element={<RequireMember><p>Dashboard</p></RequireMember>} />
            <Route path="/member/complete-profile" element={<RequireMember><p>Details form</p></RequireMember>} />
          </Routes>
        </MemberAuthProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('Details form')).toBeInTheDocument());
  });

  it('lets a member with a complete profile through', async () => {
    mockFetchByUrl({ '/api/member/auth/me': { status: 200, body: { member: { ...NEW_MEMBER, profileComplete: true } } } });
    render(
      <MemoryRouter initialEntries={['/member/dashboard']}>
        <MemberAuthProvider>
          <Routes>
            <Route path="/member/dashboard" element={<RequireMember><p>Dashboard</p></RequireMember>} />
            <Route path="/member/complete-profile" element={<RequireMember><p>Details form</p></RequireMember>} />
          </Routes>
        </MemberAuthProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('Dashboard')).toBeInTheDocument());
  });
});

describe('MemberCompleteProfilePage', () => {
  function renderPage() {
    return render(
      <MemoryRouter initialEntries={['/member/complete-profile']}>
        <MemberAuthProvider>
          <Routes>
            <Route path="/member/complete-profile" element={<MemberCompleteProfilePage />} />
            <Route path="/member/chats" element={<p>Chats page</p>} />
          </Routes>
        </MemberAuthProvider>
      </MemoryRouter>,
    );
  }

  it('asks for all Cameroon location fields before submitting', async () => {
    mockFetchByUrl({ '/api/member/auth/me': { status: 200, body: { member: NEW_MEMBER } } });
    renderPage();
    await waitFor(() => expect(screen.getByLabelText('Region')).toBeInTheDocument());
    // The placeholder name (their email) is not shown as their name.
    expect(screen.getByLabelText('Full name')).toHaveValue('');

    fireEvent.click(screen.getByRole('button', { name: 'Enter the community' }));
    expect(screen.getAllByText('Please fill this in.').length).toBe(5);
    expect(calls.some((c) => c.url.includes('complete-profile'))).toBe(false);
  });

  it('submits Cameroon details and goes straight to the chats (the welcome message is waiting there)', async () => {
    mockFetchByUrl({
      '/api/member/auth/me': { status: 200, body: { member: NEW_MEMBER } },
      '/api/member/auth/complete-profile': { status: 200, body: { profileComplete: true, community: { id: 'hq', name: 'HQ' } } },
    });
    renderPage();
    await waitFor(() => expect(screen.getByLabelText('Region')).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Jean Ngono' } });
    // Sex, for the avatar.
    fireEvent.click(screen.getByRole('radio', { name: /Male/ }));
    fireEvent.change(screen.getByLabelText('Region'), { target: { value: 'Centre' } });
    // On joining, division, subdivision and quarter are pick-lists that follow the region.
    const listed = (label: string) => Array.from((screen.getByLabelText(label) as HTMLSelectElement).options).map((o) => o.value);
    expect(listed('Division')).toContain('Mfoundi');
    fireEvent.change(screen.getByLabelText('Division'), { target: { value: 'Mfoundi' } });
    expect(listed('Subdivision')).toContain('Yaoundé III');
    fireEvent.change(screen.getByLabelText('Subdivision'), { target: { value: 'Yaoundé III' } });
    expect(listed('Quarter')).toContain('Efoulan');
    fireEvent.change(screen.getByLabelText('Quarter'), { target: { value: 'Efoulan' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enter the community' }));

    await waitFor(() => expect(screen.getByText('Chats page')).toBeInTheDocument());
    const post = calls.find((c) => c.url.includes('/api/member/auth/complete-profile'));
    expect(post?.body).toEqual({
      name: 'Jean Ngono',
      preferredLanguage: 'en',
      sex: 'MALE',
      country: 'Cameroon',
      region: 'Centre',
      division: 'Mfoundi',
      subdivision: 'Yaoundé III',
      quarter: 'Efoulan',
    });
  });

  it('when the visitor allowed ad measurement, sends the shared event id so the sign-up is counted once', async () => {
    localStorage.setItem('gn_ads_consent', 'yes');
    try {
      mockFetchByUrl({
        '/api/member/auth/me': { status: 200, body: { member: NEW_MEMBER } },
        '/api/member/auth/complete-profile': { status: 200, body: { profileComplete: true, community: null } },
      });
      renderPage();
      await waitFor(() => expect(screen.getByLabelText('Region')).toBeInTheDocument());
      fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Jean Ngono' } });
      fireEvent.click(screen.getByRole('radio', { name: /Male/ }));
      fireEvent.change(screen.getByLabelText('Region'), { target: { value: 'Centre' } });
      fireEvent.change(screen.getByLabelText('Division'), { target: { value: 'Mfoundi' } });
      fireEvent.change(screen.getByLabelText('Subdivision'), { target: { value: 'Yaoundé III' } });
      fireEvent.change(screen.getByLabelText('Quarter'), { target: { value: 'Efoulan' } });
      fireEvent.click(screen.getByRole('button', { name: 'Enter the community' }));
      await waitFor(() => expect(screen.getByText('Chats page')).toBeInTheDocument());
      const body = calls.find((c) => c.url.includes('/api/member/auth/complete-profile'))?.body;
      expect(body.adEventId).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    } finally {
      localStorage.removeItem('gn_ads_consent');
    }
  });

  it('asks for the same five levels outside Cameroon, typed in, with only the region required', async () => {
    mockFetchByUrl({
      '/api/member/auth/me': { status: 200, body: { member: NEW_MEMBER } },
      '/api/member/auth/complete-profile': { status: 200, body: { profileComplete: true, community: null } },
    });
    renderPage();
    await waitFor(() => expect(screen.getByLabelText('Country')).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'Nigeria' } });
    // The region is now written in (no list of Cameroon regions), and the lower levels are there too.
    expect(screen.getByLabelText('Region').tagName).toBe('INPUT');
    for (const label of ['Division', 'Subdivision', 'Quarter']) expect(screen.getByLabelText(label)).toBeInTheDocument();
    expect(screen.queryByLabelText('City or town')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Ada' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enter the community' }));
    expect(await screen.findByText('Please fill this in.')).toBeInTheDocument();
    // Sex is asked of everyone.
    expect(screen.getByText('Please choose male or female.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Female/ }));

    fireEvent.change(screen.getByLabelText('Region'), { target: { value: 'Lagos State' } });
    fireEvent.change(screen.getByLabelText('Division'), { target: { value: 'Ikeja' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enter the community' }));

    await waitFor(() => expect(screen.getByText('Chats page')).toBeInTheDocument());
    const post = calls.find((c) => c.url.includes('/api/member/auth/complete-profile'));
    expect(post?.body).toEqual({ name: 'Ada', preferredLanguage: 'en', sex: 'FEMALE', country: 'Nigeria', region: 'Lagos State', division: 'Ikeja' });
  });
});
