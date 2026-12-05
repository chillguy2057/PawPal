// Language of error messages. The `code` of an error never changes and is
// what a client should branch on; only the human-readable `message` follows
// the language. Estonian is the default (the app is Estonian); a client that
// prefers English sends `Accept-Language: en`.
//
// Messages are written in English in the code and translated here at the
// edge (errorHandler), so adding a new error means adding one line below. A
// test fails when a message in src/ has no Estonian translation.

export const LANGUAGES = ['et', 'en'];
export const DEFAULT_LANGUAGE = 'et';

// "en-US,en;q=0.9,et;q=0.8" → the supported language with the highest q.
export function pickLanguage(header) {
  if (!header) return DEFAULT_LANGUAGE;
  const prefs = header
    .split(',')
    .map((part, index) => {
      const [tag, ...params] = part.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      return { lang: tag.trim().toLowerCase().split('-')[0], q: q ? Number(q.slice(2)) : 1, index };
    })
    .filter((p) => p.lang && Number.isFinite(p.q) && p.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  return prefs.find((p) => LANGUAGES.includes(p.lang))?.lang ?? DEFAULT_LANGUAGE;
}

export const ET = {
  // general
  'Authentication required': 'Palun logi sisse',
  'Invalid or expired token': 'Sessioon on aegunud või vigane, logi uuesti sisse',
  'Not allowed': 'Selleks puudub õigus',
  'Not found': 'Ei leitud',
  'Route not found': 'Sellist aadressi ei ole',
  'Invalid request': 'Vigane päring',
  'Invalid JSON': 'Vigane JSON',
  'Invalid data': 'Vigased andmed',
  'Internal server error': 'Serveri sisemine viga',
  'Database error': 'Andmebaasi viga',
  'Record already exists': 'Selline kirje on juba olemas',
  'Referenced record does not exist': 'Viidatud kirjet ei ole olemas',
  'Overlaps an existing record': 'Kattub olemasoleva kirjega',
  'Provide at least one field to update': 'Muutmiseks anna vähemalt üks väli',
  'At most 2 decimal places': 'Kõige rohkem 2 komakohta',

  // profiles
  'Profile not found': 'Profiili ei leitud',
  'Provider not found': 'Teenusepakkujat ei leitud',
  'Delete your provider profile before switching to the owner role':
    'Enne omaniku rollile üleminekut kustuta oma teenusepakkuja profiil',
  'Switch your role to caretaker or both before creating a provider profile':
    'Enne teenusepakkuja profiili loomist vaheta oma roll hoidjaks või mõlemaks',
  'Finish or cancel your open bookings first': 'Lõpeta või tühista esmalt oma pooleliolevad broneeringud',

  // pets
  'Pet not found': 'Lemmiklooma ei leitud',
  'This pet is part of an open booking': 'See lemmikloom on pooleliolevas broneeringus',
  'Unknown animal category': 'Tundmatu loomaliik',

  // services
  'Service not found': 'Teenust ei leitud',
  'Switch your role to caretaker or both before adding services':
    'Enne teenuste lisamist vaheta oma roll hoidjaks või mõlemaks',
  'Create your provider profile before adding services': 'Enne teenuste lisamist loo teenusepakkuja profiil',
  'Choose at least one animal category': 'Vali vähemalt üks loomaliik',
  'This service has bookings and cannot be deleted. Deactivate it instead (is_active: false).':
    'Sellel teenusel on broneeringuid ja seda ei saa kustutada. Deaktiveeri see selle asemel (is_active: false).',

  // availability
  'Slot not found': 'Ajavahemikku ei leitud',
  'Switch your role to caretaker or both before adding availability':
    'Enne saadavuse lisamist vaheta oma roll hoidjaks või mõlemaks',
  'Create your provider profile before adding availability': 'Enne saadavuse lisamist loo teenusepakkuja profiil',
  'The end must be after the start': 'Lõpp peab olema pärast algust',
  'The start must be in the future': 'Algus peab olema tulevikus',
  'A slot must be at least 30 minutes long': 'Ajavahemik peab olema vähemalt 30 minutit pikk',
  'A slot can be at most 30 days long': 'Ajavahemik võib olla kõige rohkem 30 päeva pikk',
  'Availability can be set at most one year ahead': 'Saadavust saab määrata kõige rohkem aasta ette',
  'You can have at most 100 upcoming slots': 'Sul võib olla kõige rohkem 100 tulevast ajavahemikku',
  'This slot overlaps another one of yours': 'See ajavahemik kattub sinu teise ajavahemikuga',
  'This slot has already ended': 'See ajavahemik on juba lõppenud',
  'Active bookings fall inside this slot. Reject or cancel them first, or keep the slot covering them.':
    'Selle ajavahemiku sisse jäävad aktiivsed broneeringud. Lükka need esmalt tagasi või tühista, või jäta ajavahemik neid katma.',
  'end_time must be after start_time': 'end_time peab olema pärast start_time',
  'Provide start_time and/or end_time': 'Anna start_time ja/või end_time',
  'to must be after from': 'to peab olema pärast from',

  // search
  'available_from and available_to must be given together': 'available_from ja available_to tuleb anda koos',
  'available_to must be after available_from': 'available_to peab olema pärast available_from',
  'min_price cannot exceed max_price': 'min_price ei tohi olla suurem kui max_price',

  // bookings
  'Booking not found': 'Broneeringut ei leitud',
  'This service is not available': 'See teenus ei ole saadaval',
  'You cannot book your own service': 'Oma teenust ei saa broneerida',
  'Start time must be in the future': 'Algusaeg peab olema tulevikus',
  'Choose at least one pet': 'Vali vähemalt üks lemmikloom',
  'Too many pets for this service': 'Selle teenuse jaoks on liiga palju lemmikloomi',
  'One or more pets were not found': 'Ühte või mitut lemmiklooma ei leitud',
  'This service does not accept one of the selected animals': 'See teenus ei võta vastu üht valitud loomadest',
  'The provider is not available at that time': 'Teenusepakkuja ei ole sel ajal saadaval',
  'The provider already has a booking at that time': 'Teenusepakkujal on sel ajal juba broneering',
  'You already requested this booking': 'Oled selle broneeringu juba taotlenud',
  'You already have a confirmed booking at this time': 'Sul on sel ajal juba kinnitatud broneering',
  'The booking start time has already passed': 'Broneeringu algusaeg on juba möödas',
  'A booking cannot be completed before it starts': 'Broneeringut ei saa lõpetada enne selle algust',
  'The booking was changed by someone else. Reload and try again.':
    'Keegi teine muutis vahepeal broneeringut. Laadi leht uuesti ja proovi veel kord.',

  // reviews
  'Only a completed booking can be reviewed': 'Arvustada saab ainult lõpetatud broneeringut',
  'You have already reviewed this booking': 'Oled seda broneeringut juba arvustanud',
  'Rating must be between 1 and 5': 'Hinnang peab olema 1 kuni 5',
  'The comment is too long': 'Kommentaar on liiga pikk',

  // messages
  'This conversation is closed: the booking ended more than 7 days ago':
    'Vestlus on suletud: broneering lõppes rohkem kui 7 päeva tagasi',
  'The message is empty': 'Sõnum on tühi',
  'The message is too long': 'Sõnum on liiga pikk',
  'Too many messages, please slow down': 'Liiga palju sõnumeid, palun oota veidi',
};

const ACTION_ET = {
  confirm: 'kinnitada',
  reject: 'tagasi lükata',
  start: 'alustada',
  complete: 'lõpetada',
  cancel: 'tühistada',
};
// "... broneeringut" (partitive)
const STATUS_ET = {
  pending: 'ootel',
  confirmed: 'kinnitatud',
  in_progress: 'käimasolevat',
  completed: 'lõpetatud',
  rejected: 'tagasi lükatud',
  cancelled: 'tühistatud',
  expired: 'aegunud',
};
const ROLE_ET = { provider: 'teenusepakkuja', owner: 'omanik' };
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Messages with values in them.
const ET_PATTERNS = [
  [/^Cannot (\w+) a booking that is (\w+)$/, (action, status) =>
    ACTION_ET[action] && STATUS_ET[status]
      ? capitalize(`${STATUS_ET[status]} broneeringut ei saa ${ACTION_ET[action]}`)
      : null],
  [/^Only the (provider|owner) can (\w+) this booking$/, (role, action) =>
    ACTION_ET[action] ? `Ainult ${ROLE_ET[role]} saab selle broneeringu ${ACTION_ET[action]}` : null],
  [/^A booking can be started at most (\d+) minutes early$/, (n) =>
    `Broneeringut saab alustada kõige rohkem ${n} minutit varem`],
  [/^Unknown action "(.*)"$/, (a) => `Tundmatu toiming "${a}"`],
  [/^Unknown animal category "(.*)"$/, (c) => `Tundmatu loomaliik "${c}"`],
  [/^Window is at most (\d+) days$/, (n) => `Ajaaken võib olla kõige rohkem ${n} päeva`],
  [/^You can have at most (\d+) services$/, (n) => `Sul võib olla kõige rohkem ${n} teenust`],
];

// Unknown messages are returned unchanged (better English than nothing).
export function translate(message, lang) {
  if (lang !== 'et' || typeof message !== 'string') return message;
  if (Object.hasOwn(ET, message)) return ET[message];
  for (const [pattern, render] of ET_PATTERNS) {
    const match = message.match(pattern);
    if (match) return render(...match.slice(1)) ?? message;
  }
  return message;
}

// Estonian texts for zod's built-in checks (zod ships no Estonian locale).
// Messages written in our schemas take precedence over this map and are
// translated by translate() instead.
const TYPE_ET = {
  string: 'tekst',
  number: 'arv',
  int: 'täisarv',
  boolean: 'tõeväärtus',
  array: 'loend',
  object: 'objekt',
  date: 'kuupäev',
};
const FORMAT_ET = {
  datetime: 'Vigane aeg: kasuta ISO 8601 vormingut koos ajavööndiga, nt 2026-12-05T09:00:00+02:00',
  uuid: 'Vigane ID',
  email: 'Vigane e-posti aadress',
  url: 'Vigane aadress',
};

export function zodErrorEt(issue) {
  switch (issue.code) {
    case 'invalid_type':
      if (issue.input === undefined) return 'Kohustuslik väli';
      return `Oodati: ${TYPE_ET[issue.expected] ?? issue.expected}`;
    case 'too_small': {
      const n = issue.minimum;
      if (issue.origin === 'string') return n <= 1 ? 'Ei tohi olla tühi' : `Peab olema vähemalt ${n} tähemärki`;
      if (issue.origin === 'array' || issue.origin === 'set') return `Vali vähemalt ${n}`;
      return issue.inclusive === false ? `Peab olema suurem kui ${n}` : `Peab olema vähemalt ${n}`;
    }
    case 'too_big': {
      const n = issue.maximum;
      if (issue.origin === 'string') return `Kõige rohkem ${n} tähemärki`;
      if (issue.origin === 'array' || issue.origin === 'set') return `Kõige rohkem ${n} valikut`;
      return issue.inclusive === false ? `Peab olema väiksem kui ${n}` : `Peab olema kõige rohkem ${n}`;
    }
    case 'invalid_format':
      return FORMAT_ET[issue.format] ?? 'Vigane vorming';
    case 'invalid_value':
      return `Lubatud väärtused: ${(issue.values ?? []).join(', ')}`;
    case 'not_multiple_of':
      return `Peab olema arvu ${issue.divisor} kordne`;
    case 'unrecognized_keys':
      return `Tundmatud väljad: ${(issue.keys ?? []).join(', ')}`;
    default:
      return 'Vigane väärtus';
  }
}
