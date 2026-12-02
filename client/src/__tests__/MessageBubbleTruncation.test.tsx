import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MessageBubble } from '../components/chat/MessageBubble';
import type { ChatMessage } from '../components/chat/types';

// WhatsApp-style long-message truncation (both group and private chats use
// this same MessageBubble component — see its own privateChat prop).

function baseMessage(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'm1',
    senderName: 'Grace',
    isOwn: false,
    body: null,
    createdAt: new Date().toISOString(),
    deleted: false,
    attachments: [],
    ...overrides,
  };
}

const noop = () => {};
const bubbleHandlers = {
  mediaBase: '/api/communities/c1/conversation',
  showSender: true,
  highlighted: false,
  onReply: noop,
  onMenu: noop,
  onReact: noop,
  onJumpTo: noop,
  onOpenPhoto: noop,
};

describe('MessageBubble — one-to-one chats show a long written message in full', () => {
  const founderWelcome = `Hello Grace, welcome to The God Nation!\n\n${'There are two ways to come back to the community at any time. '.repeat(20)}\nhttps://thegodnationacademy.org/member/welcome`;

  it('shows the founder\'s welcome (about 1,500 characters) in full in a private chat, with no "Read more"', () => {
    expect(founderWelcome.length).toBeGreaterThan(1000);
    render(<MessageBubble m={baseMessage({ body: founderWelcome })} {...bubbleHandlers} privateChat />);
    expect(screen.queryByRole('button', { name: 'Read more' })).toBeNull();
    const text = screen.getByText((_, el) => el?.tagName === 'DIV' && el.className.includes('text-slate-900') && el.textContent === founderWelcome);
    expect(text.className).not.toContain('line-clamp-4');
  });

  it('still cuts an extremely long private message, and long messages in a group are cut as before', () => {
    render(<MessageBubble m={baseMessage({ body: 'x'.repeat(3100) })} {...bubbleHandlers} privateChat />);
    expect(screen.getByRole('button', { name: 'Read more' })).toBeInTheDocument();
  });

  it('a message of the same length in a group chat is still cut', () => {
    render(<MessageBubble m={baseMessage({ body: founderWelcome })} {...bubbleHandlers} />);
    expect(screen.getByRole('button', { name: 'Read more' })).toBeInTheDocument();
  });
});

describe('MessageBubble — long message truncation', () => {
  it('renders a short message normally, with no "Read more" control', () => {
    render(<MessageBubble m={baseMessage({ body: 'See you at the meeting tomorrow!' })} {...bubbleHandlers} />);
    expect(screen.getByText('See you at the meeting tomorrow!')).toBeInTheDocument();
    expect(screen.queryByText('Read more')).not.toBeInTheDocument();
  });

  it('clamps a long message and offers "Read more", which reveals the full text and preserves it exactly (formatting, emoji, links)', () => {
    const longBody = `Here is the full plan for Sunday 🙏\nhttps://example.com/plan\n${'Word '.repeat(80)}`;
    const { container } = render(<MessageBubble m={baseMessage({ body: longBody })} {...bubbleHandlers} />);

    // The message text sits in one block that carries the clamp.
    const text = () => screen.getByText((_, el) => el?.getAttribute('data-testid') === null && el.textContent === longBody && el.tagName === 'DIV' && el.className.includes('text-slate-900'));
    expect(text().className).toContain('line-clamp-4');
    expect(container.querySelector('a')).toHaveAttribute('href', 'https://example.com/plan');

    const readMore = screen.getByRole('button', { name: 'Read more' });
    fireEvent.click(readMore);

    expect(text().className).not.toContain('line-clamp-4');
    expect(text().textContent).toBe(longBody);
    expect(screen.getByRole('button', { name: 'Read less' })).toBeInTheDocument();
  });

  it('"Read less" collapses it again', () => {
    const longBody = 'x'.repeat(400);
    render(<MessageBubble m={baseMessage({ body: longBody })} {...bubbleHandlers} />);

    fireEvent.click(screen.getByRole('button', { name: 'Read more' }));
    fireEvent.click(screen.getByRole('button', { name: 'Read less' }));

    const text = screen.getByText((_, el) => el?.tagName === 'DIV' && el.textContent === longBody && el.className.includes('text-slate-900'));
    expect(text.className).toContain('line-clamp-4');
  });

  it('a message with many short lines (over 7) is also treated as long, even under the character threshold', () => {
    const manyLines = Array.from({ length: 10 }, (_, i) => `Line ${i}`).join('\n');
    render(<MessageBubble m={baseMessage({ body: manyLines })} {...bubbleHandlers} />);
    expect(screen.getByRole('button', { name: 'Read more' })).toBeInTheDocument();
  });

  it('works in a private chat bubble too (privateChat=true), for an extremely long message', () => {
    const longBody = 'y'.repeat(3200);
    render(<MessageBubble m={baseMessage({ body: longBody, isOwn: true })} {...bubbleHandlers} privateChat />);
    expect(screen.getByRole('button', { name: 'Read more' })).toBeInTheDocument();
  });

  it('clicking "Read more" does not trigger the bubble\'s own reply/long-press handlers', () => {
    const onMenu = vi.fn();
    const longBody = 'z'.repeat(400);
    render(<MessageBubble m={baseMessage({ body: longBody })} {...bubbleHandlers} onMenu={onMenu} />);
    fireEvent.click(screen.getByRole('button', { name: 'Read more' }));
    expect(onMenu).not.toHaveBeenCalled();
  });
});

describe('MessageBubble — the controls on a long translated message', () => {
  it('Read comfortably comes first, before the text; under the text: Read more, then Show original', () => {
    const long = 'Word '.repeat(120);
    render(<MessageBubble m={baseMessage({ body: long, translation: { sourceLanguage: 'fr', translatedBody: long } })} {...bubbleHandlers} />);
    const comfort = screen.getByRole('button', { name: 'Read comfortably' });
    const text = screen.getByText((_, el) => el?.tagName === 'DIV' && el.textContent === long && el.className.includes('text-slate-900'));
    const more = screen.getByRole('button', { name: 'Read more' });
    const original = screen.getByRole('button', { name: 'Show original' });
    const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(comfort, text)).toBe(true);
    expect(before(text, more)).toBe(true);
    expect(before(more, original)).toBe(true);
    // Read more and Show original are stacked, one per line.
    expect(more.parentElement).toBe(original.closest('div'));
    expect(more.parentElement?.className).toContain('flex-col');
  });
});

describe('MessageBubble — a voice note\'s long written text', () => {
  it('in a group, shows only its first lines with "Read more"; in a private chat, in full', () => {
    const long = `Beloved, today we talk about prayer. ${'Prayer opens the gates of Heaven. '.repeat(20)}`;
    const m = baseMessage({ body: null, transcript: { sourceLanguage: 'en', text: long, translated: false, original: null } } as any);
    const { unmount } = render(<MessageBubble m={m} {...bubbleHandlers} />);
    const box = screen.getByTestId(`transcript-${m.id}`);
    expect(box.className).toContain('max-h-[5.25rem]');
    fireEvent.click(screen.getByTestId(`transcript-more-${m.id}`));
    expect(screen.getByTestId(`transcript-${m.id}`).className ?? '').not.toContain('max-h');
    expect(screen.getByTestId(`transcript-more-${m.id}`)).toHaveTextContent('Read less');
    unmount();
    render(<MessageBubble m={m} {...bubbleHandlers} privateChat />);
    expect(screen.queryByTestId(`transcript-more-${m.id}`)).toBeNull();
  });
});

