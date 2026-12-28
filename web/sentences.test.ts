import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import fr from './locales/fr.json';
import { boldParts, sentences } from './sentences.ts';

describe('sentences', () => {
  it('cuts after each sentence, whatever starts the next one', () => {
    expect(sentences('Les fichiers de fail2ban. jail.conf se lit seulement : rien de plus. BanviewR teste.')).toEqual([
      'Les fichiers de fail2ban.',
      'jail.conf se lit seulement : rien de plus.',
      'BanviewR teste.',
    ]);
  });

  it('leaves short forms, file names and numbers whole', () => {
    expect(sentences('A list, e.g. DROP, in jail.d/a.local (v0.69.0)')).toHaveLength(1);
    expect(sentences('')).toEqual([]);
  });
});

describe('boldParts', () => {
  it('sets the marked words apart, and leaves other brackets as text', () => {
    expect(boldParts('<b>15 s</b> in jail.d/<jail>.local')).toEqual([
      { part: '15 s', bold: true },
      { part: ' in jail.d/<jail>.local', bold: false },
    ]);
  });

  it('never cuts a marked word in two, in any text of the app', () => {
    const texts = (o: object): string[] => Object.values(o).flatMap((v) => (typeof v === 'string' ? [v] : texts(v)));
    const cut = [...texts(en), ...texts(fr)].flatMap(sentences).filter((s) => {
      return s.split('<b>').length !== s.split('</b>').length;
    });
    expect(cut).toEqual([]);
  });
});
