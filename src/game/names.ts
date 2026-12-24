import { type Language, language } from '../i18n';

const NAMES: Record<Language, string[]> = {
  en: ['Flurry', 'Sir Frostington', 'Pudding', 'Marshmallow', 'Biscuit', 'Lady Icicle', 'Captain Carrot', 'Dumpling', 'Professor Drift', 'Nippy', 'Mitten', 'Snowbert', 'Tuftikins', 'Old Chilly', 'Blizzy', 'Baron von Brr', 'Pavlova', 'Sprinkle'],
  nl: ['Vlokje', 'Sir Vriesalot', 'Oliebol', 'Poffertje', 'Pepernoot', 'Barones IJspegel', 'Kapitein Wortel', 'Bibber', 'Professor Poolwind', 'Rillie', 'Wantje', 'Sneeuwbert', 'Stroopwafel', 'Ome Kou', 'Winterpeen', 'Baron van Brr', 'Schuimpje', 'Kruimel'],
};

type Lines = Record<'hello' | 'dance' | 'poke', string[]>;
const LINES: Record<Language, Lines> = {
  en: {
    hello: ['Hi there! {name}, at your service.', 'Oh good, company!', 'Lovely weather, minus five.', 'You came back!', 'Hello! Do I have something on my nose?'],
    dance: ['This one is my favourite!', 'Mind your toes!', 'Everybody, shuffle!', 'I learned this from a penguin.'],
    poke: ['Hee hee, that tickles!', 'Careful, I am mostly air.', 'Again! Again!', 'Is it warm out here, or is it just me?', 'I have been working on my core. It is snow.', 'No sudden summers, please.', 'My favourite food? Brrr-ritos.'],
  },
  nl: {
    hello: ['Hoi! {name}, aangenaam.', 'Hè gezellig, bezoek!', 'Heerlijk weertje, min vijf.', 'Je bent er weer!', 'Hallo! Zit er iets op mijn neus?'],
    dance: ['Dit is mijn lievelingsliedje!', 'Pas op je tenen!', 'Allemaal schuifelen!', 'Dit heb ik van een pinguïn geleerd.'],
    poke: ['Hihi, dat kietelt!', 'Voorzichtig, ik ben vooral lucht.', 'Nog een keer!', 'Is het hier zo warm, of ligt het aan mij?', 'Ik ben een beetje een koukleum.', 'Geen onverwachte zomers graag.', 'Mijn lievelingseten? IJs. Of is dat gek?'],
  },
};

const pick = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)];

export function randomName(taken: string[]): string {
  const names = NAMES[language()];
  const free = names.filter((n) => !taken.includes(n));
  return pick(free.length ? free : names);
}

const last: Partial<Record<keyof Lines, string>> = {};
export function randomLine(kind: keyof Lines, name: string): string {
  const line = pick(LINES[language()][kind].filter((l) => l !== last[kind]));
  last[kind] = line;
  return line.replace('{name}', name || (language() === 'nl' ? 'een sneeuwpop' : 'a snowman'));
}
