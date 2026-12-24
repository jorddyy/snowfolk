const NAMES = ['Flurry', 'Sir Frostington', 'Pudding', 'Marshmallow', 'Biscuit', 'Lady Icicle', 'Captain Carrot', 'Dumpling', 'Professor Drift', 'Nippy', 'Mitten', 'Snowbert', 'Tuftikins', 'Old Chilly', 'Blizzy', 'Baron von Brr', 'Pavlova', 'Sprinkle'];

const LINES = {
  hello: ['Hi there! {name}, at your service.', 'Oh good, company!', 'Lovely weather, minus five.', 'You came back!', 'Hello! Do I have something on my nose?'],
  dance: ['This one is my favourite!', 'Mind your toes!', 'Everybody, shuffle!', 'I learned this from a penguin.'],
  poke: ['Hee hee, that tickles!', 'Careful, I am mostly air.', 'Again! Again!', 'Is it warm out here, or is it just me?', 'I have been working on my core. It is snow.', 'No sudden summers, please.', 'My favourite food? Brrr-ritos.'],
};

const pick = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)];

export function randomName(taken: string[]): string {
  const free = NAMES.filter((n) => !taken.includes(n));
  return pick(free.length ? free : NAMES);
}

const last: Partial<Record<keyof typeof LINES, string>> = {};
export function randomLine(kind: keyof typeof LINES, name: string): string {
  const line = pick(LINES[kind].filter((l) => l !== last[kind]));
  last[kind] = line;
  return line.replace('{name}', name || 'a snowman');
}
