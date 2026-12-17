import { describe, it, expect, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ChildSafetyPage } from '../pages/ChildSafetyPage';
import i18n from '../i18n';

// The published standards against child sexual abuse and exploitation (CSAE) that Google Play asks of every Social app (17 December 2026).
afterEach(() => {
  i18n.changeLanguage('en');
});

describe('Child safety standards page', () => {
  it('states zero tolerance, adults 18 and over, how to report and block, what we do, reporting to the authorities and the contact', () => {
    render(<MemoryRouter><ChildSafetyPage /></MemoryRouter>);
    const page = screen.getByTestId('child-safety');
    expect(page).toHaveTextContent('Child safety standards: The God Nation');
    for (const part of ['zero tolerance', 'child sexual abuse material (CSAM)', 'adults aged 18 and over', 'report another member, a private message, a post or a comment', 'block a person', 'remove the content', 'report it to the competent authorities', 'cooperate with law enforcement', 'contact@thegodnationacademy.org']) {
      expect(page, part).toHaveTextContent(new RegExp(part.replace(/[()]/g, '\\$&'), 'i'));
    }
  });

  it('is also written in French', async () => {
    await i18n.changeLanguage('fr');
    render(<MemoryRouter><ChildSafetyPage /></MemoryRouter>);
    const page = screen.getByTestId('child-safety');
    expect(page).toHaveTextContent('Normes de protection des enfants : The God Nation');
    expect(page).toHaveTextContent('tolérance zéro');
    expect(page).toHaveTextContent('18 ans et plus');
    expect(page).toHaveTextContent('autorités compétentes');
  });
});
