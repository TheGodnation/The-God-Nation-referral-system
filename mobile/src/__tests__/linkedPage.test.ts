import { describe, expect, it } from 'vitest';
import { linkedPage } from '../core/urlGuard';

const G = { allowedHosts: ['thegodnationacademy.org', 'www.thegodnationacademy.org'] };
const at = (rest: string) => linkedPage(`https://thegodnationacademy.org${rest}`, G);

describe('a link of our website tapped outside the app', () => {
  it('opens its page: member pages, shared posts and invitations, with what follows them', () => {
    expect(at('/member/chats/group/abc')).toBe('/member/chats/group/abc');
    expect(at('/g/123?ref=ABC')).toBe('/g/123?ref=ABC');
    expect(at('/register?ref=A+B#top')).toBe('/register?ref=A+B#top');
    expect(at('/')).toBe('/');
  });

  it('never opens the server\'s own addresses, however they are written', () => {
    for (const p of ['/api/mobile/enter?code=x', '/API/mobile/enter?code=x', '/%61pi/mobile/enter?code=x', '//api/x', '/x/..%2fapi/y', '/api']) expect(at(p)).toBeNull();
    expect(at('/apiary')).toBe('/apiary');
  });

  it('ignores other websites, other kinds of address and nonsense', () => {
    for (const u of ['https://evil.example/member/chats', 'https://thegodnationacademy.org.evil.example/', 'https://a@thegodnationacademy.org/', 'http://thegodnationacademy.org/', 'godnation://member/chats', 'javascript:alert(1)', 'about:blank', '', null, undefined, 5, `https://thegodnationacademy.org/${'a'.repeat(2100)}`, 'https://thegodnationacademy.org/%zz']) expect(linkedPage(u, G)).toBeNull();
  });
});
