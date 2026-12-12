import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ContinueStudy, studyStep } from '../components/learn/MyStudy';
import type { SchoolBook, SchoolSummary } from '../components/learn/schoolBits';

// "My study": the step worked out from the study summary, and the "Continue" strip on Home.

const book = (n: number, over: Partial<SchoolBook> = {}): SchoolBook => ({
  id: `b${n}`, trainingOrder: n, titleEn: `Book title ${n}`, titleFr: null, descriptionEn: null, descriptionFr: null, unlocked: false, canRead: false, exam: { id: `e${n}`, passMark: 70, bestPercentage: null, passed: false }, ...over,
});
const summary = (books: SchoolBook[], over: Partial<SchoolSummary> = {}): SchoolSummary => ({ enrollment: 'ACTIVE', books, price: 1200, ...over });

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('studyStep', () => {
  it('start, approval, paused, read, exam, retake, next, checking, done', () => {
    expect(studyStep(summary([book(1)], { enrollment: 'NONE' }), false).kind).toBe('start');
    expect(studyStep(summary([book(1)], { enrollment: 'REQUESTED' }), true).kind).toBe('start');
    expect(studyStep(summary([book(1)], { enrollment: 'REQUESTED' }), false).kind).toBe('approval');
    expect(studyStep(summary([book(1)], { enrollment: 'REVOKED' }), false).kind).toBe('paused');
    expect(studyStep(summary([book(1, { unlocked: true, canRead: true, pageCount: 100, lastPage: 40 })]), false).kind).toBe('read');
    expect(studyStep(summary([book(1, { unlocked: true, canRead: true, pageCount: 100, lastPage: 100 })]), false).kind).toBe('exam');
    expect(studyStep(summary([book(1, { unlocked: true, exam: { id: 'e1', passMark: 70, bestPercentage: 50, passed: false, block: 'NEEDS_RETAKE' } })]), false).kind).toBe('retake');
    const passed = book(1, { unlocked: true, exam: { id: 'e1', passMark: 70, bestPercentage: 80, passed: true } });
    expect(studyStep(summary([passed, book(2, { lockedBecause: 'PAYMENT' })]), false).kind).toBe('next');
    expect(studyStep(summary([{ ...passed, payment: 'CLAIMED' }, book(2, { lockedBecause: 'PAYMENT' })]), false).kind).toBe('checking');
    expect(studyStep(summary([passed]), false).kind).toBe('done');
  });
});

describe('Continue on Home', () => {
  it('shows "Continue Book 2 · page 34 of 120" for someone reading, one tap into the book', async () => {
    const world = { training: summary([book(1, { unlocked: true, exam: { id: 'e1', passMark: 70, bestPercentage: 80, passed: true } }), book(2, { unlocked: true, canRead: true, pageCount: 120, lastPage: 34 })]) };
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => world })));
    render(<MemoryRouter><ContinueStudy /></MemoryRouter>);
    const strip = await screen.findByTestId('home-continue-study');
    expect(strip).toHaveTextContent('Continue Book 2');
    expect(strip).toHaveTextContent('Page 34 of 120 · 28%');
    expect(strip).toHaveAttribute('href', '/member/read/b2');
  });

  it('shows nothing for someone not studying', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ training: summary([book(1)], { enrollment: 'NONE' }) }) })));
    const { container } = render(<MemoryRouter><ContinueStudy /></MemoryRouter>);
    await new Promise((r) => setTimeout(r, 30));
    expect(container).toBeEmptyDOMElement();
  });
});
