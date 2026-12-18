import { describe, it, expect } from 'vitest';
import { bodyAsShown, markOriginalShown } from '../lib/shownBody';
import { copyableText } from '../components/chat/ChatActions';
import type { ChatMessage } from '../components/chat/types';

// Copying a message gives what the reader sees (the founder, 18 December 2026): a French reader copies the French text of a message
// written in English, an English reader copies the English text; "Show original" copies the original.

const msg = (over: Record<string, unknown> = {}) =>
  ({ id: 'm1', body: 'Hello, welcome to The God Nation.', senderName: 'Stanley', createdAt: '2026-12-18T10:00:00Z', deleted: false, translation: { sourceLanguage: 'en', translatedBody: 'Bonjour, bienvenue à The God Nation.' }, ...over }) as unknown as ChatMessage;

describe('Copying shows what the reader sees', () => {
  it('gives the translated text by default, the original when "Show original" is on, and the plain text when there is no translation', () => {
    expect(bodyAsShown(msg())).toBe('Bonjour, bienvenue à The God Nation.');
    markOriginalShown('m1', true);
    expect(bodyAsShown(msg())).toBe('Hello, welcome to The God Nation.');
    markOriginalShown('m1', false);
    expect(bodyAsShown(msg())).toBe('Bonjour, bienvenue à The God Nation.');
    expect(bodyAsShown(msg({ translation: null }))).toBe('Hello, welcome to The God Nation.');
  });

  it('copying several selected messages also uses the shown text', () => {
    const text = copyableText([msg(), msg({ id: 'm2', body: 'Bonne nuit', translation: null })], 'fr-FR');
    expect(text).toContain('Stanley: Bonjour, bienvenue à The God Nation.');
    expect(text).toContain('Stanley: Bonne nuit');
    expect(text).not.toContain('Hello, welcome');
  });
});
