// A text cut after each sentence, to show one per line. Not after a short form, nor inside jail.local
export const sentences = (text: string) => text.split(/(?<=[.!?])(?<!\b(?:e\.g|i\.e|ex|etc|vs)\.)\s+/u).filter(Boolean);

// The words between <b> and </b>, apart from the rest: nothing else is read as markup
export const boldParts = (text: string) =>
  text
    .split(/<b>(.*?)<\/b>/)
    .map((part, i) => ({ part, bold: i % 2 === 1 }))
    .filter(({ part }) => part !== '');
