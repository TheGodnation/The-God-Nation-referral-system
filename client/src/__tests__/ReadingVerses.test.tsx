import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ReadingText } from '../pages/MemberDailyReadingPage';

const boxes = (body: string) => {
  const { container, unmount } = render(<ReadingText body={body} />);
  const found = [...container.querySelectorAll('blockquote')].map((q) => q.textContent);
  const paragraphs = [...container.querySelectorAll('p')].map((p) => p.textContent);
  unmount();
  return { found, paragraphs };
};

describe('Bible verses on the reading page', () => {
  it('sets a verse that ends its sentence in its own box, in English and in French, keeping the words around it', () => {
    const en = boxes('Ezekiel 36:26 says, "I will give you a new heart and put a new spirit within you." Notice who does it.');
    expect(en.found).toEqual(['“I will give you a new heart and put a new spirit within you.”Ezekiel 36:26']);
    expect(en.paragraphs).toEqual(['Ezekiel 36:26 says,', 'Notice who does it.']);
    const fr = boxes('Jean 10.9 dit : « Moi, je suis la porte. Si quelqu\'un entre par moi, il sera sauvé. » Venez à Lui.');
    expect(fr.found).toHaveLength(1);
    expect(fr.paragraphs).toEqual(['Jean 10.9 dit :', 'Venez à Lui.']);
  });

  it('leaves a verse in the line when the sentence carries on from it', () => {
    const body = 'Romans 13:8 says, "Owe no one anything except to love one another," so make that your goal.';
    expect(boxes(body)).toEqual({ found: [], paragraphs: [body] });
  });

  it('draws a paragraph without a quoted verse as it is', () => {
    render(<ReadingText body="The new exercise book looked like the old one." />);
    expect(screen.getByText('The new exercise book looked like the old one.')).toBeInTheDocument();
  });
});
