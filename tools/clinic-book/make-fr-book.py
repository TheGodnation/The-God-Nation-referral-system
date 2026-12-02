#!/usr/bin/env python3
"""Puts the French Dominion Clinic book together, in the same shape as the English Word book, for build-phone-pdf.cjs.

    python3 tools/clinic-book/make-fr-book.py <front_back_fr.md> <days_source_fr.md> <out.md>

The 31 days come from the French source used by the app (dominion_clinic_month1_days_source_fr.md); the pages before and after
them from the French front and back pages. The answers and their reasons are never put in the reader's book.
"""
import re
import sys

WEEKDAYS = {'MONDAY': 'LUNDI', 'TUESDAY': 'MARDI', 'WEDNESDAY': 'MERCREDI', 'THURSDAY': 'JEUDI', 'FRIDAY': 'VENDREDI', 'SATURDAY': 'SAMEDI', 'SUNDAY': 'DIMANCHE'}
SHORT = {'MONDAY': 'LUN', 'TUESDAY': 'MAR', 'WEDNESDAY': 'MER', 'THURSDAY': 'JEU', 'FRIDAY': 'VEN', 'SATURDAY': 'SAM', 'SUNDAY': 'DIM'}
MONTHS = {'JANUARY': 'JANVIER', 'FEBRUARY': 'FÉVRIER', 'MARCH': 'MARS', 'APRIL': 'AVRIL', 'MAY': 'MAI', 'JUNE': 'JUIN', 'JULY': 'JUILLET',
          'AUGUST': 'AOÛT', 'SEPTEMBER': 'SEPTEMBRE', 'OCTOBER': 'OCTOBRE', 'NOVEMBER': 'NOVEMBRE', 'DECEMBER': 'DÉCEMBRE'}
SHORT_MONTHS = {'JANUARY': 'janv.', 'FEBRUARY': 'févr.', 'MARCH': 'mars', 'APRIL': 'avr.', 'MAY': 'mai', 'JUNE': 'juin', 'JULY': 'juil.',
                'AUGUST': 'août', 'SEPTEMBER': 'sept.', 'OCTOBER': 'oct.', 'NOVEMBER': 'nov.', 'DECEMBER': 'déc.'}
DAY_LINE = re.compile(r'^\*\*DAY (\d+) \| (\w+), (\d+) (\w+) (\d{4})\*\*\s*$')


def split_days(text):
    days, current = [], None
    for line in text.splitlines():
        m = DAY_LINE.match(line)
        if m:
            current = {'n': int(m.group(1)), 'weekday': m.group(2), 'day': m.group(3), 'month': m.group(4), 'year': m.group(5), 'lines': []}
            days.append(current)
        elif current is not None:
            current['lines'].append(line)
    return days


def upper_fr(s):
    return s.upper()


def convert_day(d):
    out = [f"**JOUR {d['n']}** {WEEKDAYS[d['weekday']]} {d['day']} {MONTHS[d['month']]} {d['year']}", '']
    title = None
    mode = 'teaching'  # teaching -> practice -> questions
    lines = d['lines']
    i = 0
    while i < len(lines):
        line = lines[i]
        s = line.strip()
        if title is None and s.startswith('# '):
            title = s[2:].strip()
            out += [f'# **{title}**', '']
            i += 1
            continue
        if s.startswith('*Answers:') or s.startswith('*Why:'):
            i += 1
            continue
        if s.startswith('## '):
            heading = s[3:].strip()
            if re.match(r"^Commencez par ceci aujourd", heading, re.I):
                mode = 'practice'
                out += ["## **COMMENCEZ PAR CECI AUJOURD'HUI**", '']
            else:
                out += [f'## **{upper_fr(heading)}**', '']
            i += 1
            continue
        if s.lower() == '**five questions**' or s.lower() == '**cinq questions**':
            mode = 'questions'
            out += ['## **CINQ QUESTIONS**', '']
            i += 1
            continue
        if mode == 'practice':
            m = re.match(r'^(\d+)\.\s+\*\*(.+?)\*\*\s*(.*)$', s)
            if m:
                out += [f'**{m.group(1)}. {m.group(2)}** {m.group(3)}'.rstrip(), '']
                i += 1
                continue
            m = re.match(r"^\*\*Aujourd'hui\.?\*\*\s*(.*)$", s)
            if m:
                out += [f"**AUJOURD'HUI.** {m.group(1)}", '']
                i += 1
                continue
            if re.match(r'^\*\*Retenez\.?\*\*\s*$', s):
                out += ['**RETENEZ**', '']
                i += 1
                while i < len(lines) and lines[i].strip().startswith('- '):
                    out.append('-   ' + lines[i].strip()[2:])
                    i += 1
                out.append('')
                continue
            m = re.match(r'^\*\*Dites\s*:\*\*\s*(.*)$', s)
            if m:
                out += [f'**DITES :** {m.group(1)}', '']
                i += 1
                continue
            m = re.match(r'^\*\*Partagez\s*:\*\*\s*(.*)$', s)
            if m:
                out += [f'**PARTAGEZ :** {m.group(1)}', '']
                i += 1
                continue
            m = re.match(r'^\*\*Source\s*:\*\*\s*(.*)$', s)
            if m:
                rest = m.group(1)
                cut = rest.find('. ')
                ref, after = (rest[:cut], rest[cut:]) if cut > 0 else (rest.rstrip('.'), '.')
                out += [f'**SOURCE : {ref}**{after}', '']
                i += 1
                continue
        if mode == 'questions':
            m = re.match(r'^(\d+)\.\s+(.*)$', s)
            if m and not line.startswith(' '):
                out += [f'**{m.group(1)}. {m.group(2)}**', '']
                i += 1
                continue
            m = re.match(r'^([A-C])\.\s+(.*)$', s)
            if m:
                out += [f'☐ {m.group(1)}. {m.group(2)}', '']
                i += 1
                continue
            if s.startswith('> '):
                out += [f'*{s[2:].strip()}*', '']
                i += 1
                continue
        out.append(line)
        i += 1
    return title, out


def main():
    front_back, days_src, target = sys.argv[1:4]
    template = open(front_back, encoding='utf-8').read()
    template = re.sub(r'<!--.*?-->\s*', '', template, flags=re.S)
    days = split_days(open(days_src, encoding='utf-8').read())
    assert len(days) == 31, f'expected 31 days, found {len(days)}'
    contents, body = [], []
    for d in days:
        title, lines = convert_day(d)
        assert title, f"day {d['n']} has no title"
        contents += [f"**Jour {d['n']} {title}**\\", f"{SHORT[d['weekday']]} {d['day']} {SHORT_MONTHS[d['month']]}", '']
        body += lines + ['']
    text = template.replace('@@CONTENTS@@', '\n'.join(contents).rstrip()).replace('@@DAYS@@', '\n'.join(body).rstrip())
    # Collapse runs of blank lines.
    text = re.sub(r'\n{3,}', '\n\n', text)
    open(target, 'w', encoding='utf-8').write(text)
    print('written', target)


if __name__ == '__main__':
    main()
