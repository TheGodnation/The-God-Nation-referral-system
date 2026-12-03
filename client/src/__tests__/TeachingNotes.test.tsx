import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QuestionCard } from '../components/admin/AssessmentsTab';

// The founder's teaching notes (3 December 2026): kept with each exam question, shown to the central
// admin in the exam editor, and to students with the right answers once their exam is finished.
const question = (over: Record<string, unknown> = {}) => ({
  id: 'q1',
  textEn: 'The Greek word dikaiosune, translated righteousness, carried what meaning?',
  textFr: null,
  order: 0,
  points: 1,
  setNumber: 1,
  options: [
    { id: 'o1', textEn: 'The standing of a person declared not guilty', textFr: null, isCorrect: true, order: 0 },
    { id: 'o2', textEn: 'The peaceful feeling of a good life', textFr: null, isCorrect: false, order: 1 },
  ],
  ...over,
});

describe('teaching notes in the exam editor', () => {
  it('shows the note in English and French under the answers', () => {
    render(<QuestionCard question={question({ noteEn: 'This is the standing God gives: not guilty.', noteFr: "C'est la position que Dieu donne : non coupable." })} locked onChanged={() => {}} />);
    const note = screen.getByTestId('teaching-note');
    expect(note).toHaveTextContent('Teaching note (students see it with the right answers after their exam)');
    expect(note).toHaveTextContent('This is the standing God gives: not guilty.');
    expect(note).toHaveTextContent("C'est la position que Dieu donne : non coupable.");
  });

  it('shows nothing for a question without a note', () => {
    render(<QuestionCard question={question()} locked onChanged={() => {}} />);
    expect(screen.queryByTestId('teaching-note')).toBeNull();
  });
});
