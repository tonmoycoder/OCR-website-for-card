const BD_WORD_MAP: Record<string, string> = {
  'মোঃ': 'MD',
  'মো:': 'MD',
  'মোহাঃ': 'MD',
  'মোছাঃ': 'MST',
  'মোছা:': 'MST',
  'মহাঃ': 'MAHA',
  'মুসাবত': 'MUSABBAT',
  'শ্রী': 'SRI',
  'নাইম': 'NAIM',
  'নাঈম': 'NAIM',
  'ইসলাম': 'ISLAM',
  'হোসেন': 'HOSSAIN',
  'হোসাইন': 'HOSSAIN',
  'খাতুন': 'KHATUN',
  'আক্তার': 'AKTER',
  'আখতার': 'AKTER',
  'রহমান': 'RAHMAN',
  'আহমেদ': 'AHMED',
  'উদ্দিন': 'UDDIN',
  'উদ্দীন': 'UDDIN',
  'আলী': 'ALI',
  'বেগম': 'BEGUM',
  'হক': 'HAQUE',
  'মিয়া': 'MIA',
  'মিয়া': 'MIA',
  'বদর': 'BADUR',
  'ফরহাদ': 'FARHAD',
  'সহিব': 'SAHIB',
  'লাবনী': 'LABONI',
  'ফাতেমা': 'FATEMA',
  'পারভীন': 'PARVIN',
  'রওশনারা': 'ROUSHANARA',
  'জান্নাতুল': 'JANNATUL',
  'মাওয়া': 'MAWYA',
  'মাওয়া': 'MAWYA',
  'রোজা': 'ROZA',
  'রাসেল': 'RASEL',
  'হাসিব': 'HASIB',
  'রেহেনা': 'REHENA',
  'হাবিবুর': 'HABIBUR',
  'জামিলা': 'JAMILA',
  'জামাল': 'JAMAL',
  'বেলী': 'BELI',
  'নারগিছ': 'NARGIS',
  'নারগিস': 'NARGIS',
  'মছেদ': 'MOSAD',
  'রজব': 'ROJOB',
  'সুরস': 'SUROS',
  'সুরেশ': 'SURESH',
  'মতিয়ার': 'MATIAR',
  'মতিয়ার': 'MATIAR',
  'আনারুল': 'ANARUL',
  'চাঁদ': 'CHAND',
  'মন্ডল': 'MONDAL',
  'মণ্ডল': 'MONDAL',
  'খোদেজা': 'KHODEJA',
  'শেখ': 'SHEIKH',
  'খান': 'KHAN',
  'চৌধুরী': 'CHOWDHURY',
  'রহমত': 'RAHMAT',
  'হালিমা': 'HALIMA',
  'আজিজুল': 'AZIZUL',
  'মনোয়ারা': 'MANOWARA',
  'বেলেহার': 'BELAHER',
  'নুর': 'NUR',
  'বক্স': 'BOX',
  'সুরমান': 'SURMAN',
  'লাকি': 'LAKY',
  'নিজাম': 'NIZAM',
  'ছামেনা': 'SAMENA',
  'আজেহার': 'AZAHER',
  'আশা': 'ASA',
  'বানু': 'BANU',
  'তেতুল': 'TETUL',
  'মল্লিক': 'MALLICK',
  'ছামিরন': 'SAMIRON',
  'হাফিজুল': 'HAFIZUL',
  'আশানূর': 'ASHANUR',
  'জহির': 'ZAHIR',
  'আলম': 'ALAM',
  'ফরিদা': 'FARIDA',
  'মিলন': 'MILON',
  'জিহাদ': 'JIHAD',
  'শিমুল': 'SHIMUL',
  'রুনা': 'RUNA',
};

const BN_CONSONANTS: Record<string, string> = {
  'ক': 'k', 'খ': 'kh', 'গ': 'g', 'ঘ': 'gh', 'ঙ': 'ng',
  'চ': 'ch', 'ছ': 'chh', 'জ': 'j', 'ঝ': 'jh', 'ঞ': 'n',
  'ট': 't', 'ঠ': 'th', 'ড': 'd', 'ঢ': 'dh', 'ণ': 'n',
  'ত': 't', 'থ': 'th', 'দ': 'd', 'ধ': 'dh', 'ন': 'n',
  'প': 'p', 'ফ': 'f', 'ব': 'b', 'ভ': 'bh', 'ম': 'm',
  'য': 'j', 'র': 'r', 'ল': 'l', 'শ': 'sh', 'ষ': 'sh',
  'স': 's', 'হ': 'h', 'ড়': 'r', 'ড়': 'r', 'ঢ়': 'rh', 'ঢ়': 'rh',
  'য়': 'y', 'য়': 'y', 'ৎ': 't',
};

const BN_INDEP_VOWELS: Record<string, string> = {
  'অ': 'a', 'আ': 'a', 'ই': 'i', 'ঈ': 'i', 'উ': 'u', 'ঊ': 'u',
  'ঋ': 'ri', 'এ': 'e', 'ঐ': 'oi', 'ও': 'o', 'ঔ': 'ou',
};

const BN_MATRAS: Record<string, string> = {
  'া': 'a', 'ি': 'i', 'ী': 'i', 'ু': 'u', 'ূ': 'u',
  'ৃ': 'ri', 'ে': 'e', 'ৈ': 'oi', 'ো': 'o', 'ৌ': 'ou',
};

// Matches a single Bengali orthographic syllable (akshar), e.g., "র", "ক্তা", "মো", "ঃ"
const SINGLE_AKSHAR_RE =
  /^[\u0985-\u09B9\u09DC-\u09DF](?:[\u09BC]?[\u09CD][\u0995-\u09B9\u09DC-\u09DF])*[\u0981-\u0983\u09BC\u09BE-\u09CC\u09D7]*$/;

const TRAILING_TWO_AKSHAR_SURNAMES = new Set([
  'আলী',
  'আলি',
  'হক',
  'মিয়া',
  'মিয়া',
  'খান',
  'শেখ',
  'বেগম',
  'রায়',
  'রায়',
  'দাশ',
  'দাস',
  'পাল',
  'সেন',
]);

/**
 * Repairs OCR-split single Bengali akshars (e.g. "র জ ব" -> "রজব", "আ ক্তা র" -> "আক্তার",
 * "মো ঃ র জ ব আ লী" -> "মোঃ রজব আলী") while keeping prefixes ("মোঃ", "মোছাঃ", "মহাঃ") spaced cleanly.
 */
export function repairBrokenBanglaSpacing(input: string): string {
  const preNormalized = (input || '')
    .trim()
    // Preserve clear word gaps (2+ spaces) as temporary markers before single-space cleanup
    .replace(/[ \t]{2,}/g, ' | ')
    .replace(/\s+/g, ' ')
    // Rejoin split prefix particles first and restore Bengali visarga (ঃ) if OCR emitted ASCII colon (:)
    .replace(/(^|\s)মো\s*[:ঃ](?=\s|$)/g, '$1মোঃ')
    .replace(/(^|\s)মো\s+ছা\s*[:ঃ](?=\s|$)/g, '$1মোছাঃ')
    .replace(/(^|\s)মোছা\s*[:ঃ](?=\s|$)/g, '$1মোছাঃ')
    .replace(/(^|\s)ম\s+হা\s*[:ঃ](?=\s|$)/g, '$1মহাঃ')
    .replace(/(^|\s)মহা\s*[:ঃ](?=\s|$)/g, '$1মহাঃ')
    .replace(/\s+([ঃংঁ])/g, '$1')
    .trim();

  if (!preNormalized) return '';

  const tokens = preNormalized.split(' ');
  const out: string[] = [];
  let singleRun: string[] = [];

  const flushRun = () => {
    if (singleRun.length >= 4) {
      const lastTwo = singleRun.slice(-2).join('');
      if (TRAILING_TWO_AKSHAR_SURNAMES.has(lastTwo)) {
        out.push(singleRun.slice(0, -2).join(''), lastTwo);
        singleRun = [];
        return;
      }
    }
    if (singleRun.length >= 2) {
      out.push(singleRun.join(''));
    } else if (singleRun.length === 1) {
      out.push(singleRun[0]);
    }
    singleRun = [];
  };

  for (const tok of tokens) {
    if (tok === '|') {
      flushRun();
      continue;
    }
    if (['মোঃ', 'মোছাঃ', 'মহাঃ', 'শ্রী'].includes(tok)) {
      flushRun();
      out.push(tok);
      continue;
    }
    if (SINGLE_AKSHAR_RE.test(tok)) {
      singleRun.push(tok);
    } else {
      flushRun();
      out.push(tok);
    }
  }
  flushRun();

  return out.join(' ').replace(/\s+/g, ' ').trim();
}

function transliterateWordPhonetic(word: string): string {
  const chars = Array.from(word);
  let out = '';
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    const next = chars[i + 1];

    if (BN_INDEP_VOWELS[ch]) {
      out += BN_INDEP_VOWELS[ch];
      continue;
    }

    if (BN_CONSONANTS[ch]) {
      out += BN_CONSONANTS[ch];
      if (next === '্') {
        i += 1;
      } else if (next && BN_MATRAS[next]) {
        out += BN_MATRAS[next];
        i += 1;
      } else if (next && !['ং', 'ঃ', 'ঁ'].includes(next) && i < chars.length - 1) {
        out += 'a';
      }
      continue;
    }

    if (ch === 'ং') out += 'ng';
    else if (ch === 'ঃ') out += 'h';
    else if (ch === 'ঁ') out += 'n';
    else if (/[a-zA-Z0-9]/.test(ch)) out += ch;
  }

  return out.toUpperCase();
}

/**
 * Transliterates a Bangladeshi Bangla name into standard ALL-UPPERCASE English spelling.
 */
export function transliterateBanglaNameToEnglish(banglaName: string): string {
  const cleaned = repairBrokenBanglaSpacing(banglaName)
    .replace(
      /^(?:পিতার নাম|মাতার নাম|Father's Name|Mother's Name|নাম|Name|পিতা|মাতা|Father|Mother)\s*(?:[:ঃ\-]+|\s)\s*/i,
      ''
    )
    .replace(/[।.,;:\s]+$/g, '')
    .trim();
  if (!cleaned) return '';

  return cleaned
    .split(/\s+/)
    .map((token) => {
      const bare = token.replace(/[.,।]+$/g, '');
      if (BD_WORD_MAP[token]) return BD_WORD_MAP[token];
      if (BD_WORD_MAP[bare]) return BD_WORD_MAP[bare];
      return transliterateWordPhonetic(bare);
    })
    .filter(Boolean)
    .join(' ')
    .toUpperCase();
}

const EN_TO_BN_LEXICON: Record<string, string> = (() => {
  const rev: Record<string, string> = {};
  for (const [bn, en] of Object.entries(BD_WORD_MAP)) {
    const key = en.toUpperCase();
    if (!rev[key]) {
      rev[key] = bn;
    }
  }
  return {
    ...rev,
    MD: 'মোঃ',
    'MD.': 'মোঃ',
    MOHAMMAD: 'মোহাম্মদ',
    MOHAMMED: 'মোহাম্মদ',
    MUHAMMAD: 'মুহাম্মদ',
    MST: 'মোছাঃ',
    'MST.': 'মোছাঃ',
    MOSAMMAT: 'মোছাম্মৎ',
    MOSA: 'মোছাঃ',
    MAHA: 'মহাঃ',
    'MAHA.': 'মহাঃ',
    SRI: 'শ্রী',
    SHREE: 'শ্রী',
    ABDUL: 'আব্দুল',
    ABDUR: 'আব্দুর',
    ABDULLAH: 'আব্দুল্লাহ',
    ABU: 'আবু',
    AL: 'আল',
    AMIN: 'আমিন',
    AMINA: 'আমিনা',
    ANISUR: 'আনিসুর',
    ANOWAR: 'আনোয়ার',
    ANWAR: 'আনোয়ার',
    ARIF: 'আরিফ',
    ASHRAFUL: 'আশরাফুল',
    ASMA: 'আসমা',
    AYESHA: 'আয়েশা',
    AZAD: 'আজাদ',
    BABU: 'বাবু',
    BAHARI: 'বাহারী',
    BASHIR: 'বশির',
    BIBI: 'বিবি',
    BILKIS: 'বিলকিস',
    BISWAS: 'বিশ্বাস',
    DAS: 'দাস',
    DEWAN: 'দেওয়ান',
    DULAL: 'দুলাল',
    ELIAS: 'ইলিয়াস',
    FARUK: 'ফারুক',
    FARUQ: 'ফারুক',
    FIROZ: 'ফিরোজ',
    GAZI: 'গাজী',
    GOLAM: 'গোলাম',
    HABIB: 'হাবিব',
    HAFIZ: 'হাফিজ',
    HAMID: 'হামিদ',
    HANIF: 'হানিফ',
    HARUN: 'হারুন',
    HASAN: 'হাসান',
    HASSAN: 'হাসান',
    HASHEM: 'হাশেম',
    HASINA: 'হাসিনা',
    HAZERA: 'হাজেরা',
    HELENA: 'হেলেনা',
    HOQUE: 'হক',
    HOSEN: 'হোসেন',
    HOSSEN: 'হোসেন',
    HUSSAIN: 'হোসাইন',
    IBRAHIM: 'ইব্রাহিম',
    IDRIS: 'ইদ্রিস',
    IKBAL: 'ইকবাল',
    IQBAL: 'ইকবাল',
    ISMAIL: 'ইসমাঈল',
    JAHANGIR: 'জাহাঙ্গীর',
    JALAL: 'জালাল',
    JASHIM: 'জসিম',
    JASIM: 'জসিম',
    JHORNA: 'ঝর্ণা',
    JITU: 'জিতু',
    KABIR: 'কবির',
    KAMAL: 'কামাল',
    KAMRUL: 'কামরুল',
    KARIM: 'করিম',
    KASEM: 'কাসেম',
    KAZI: 'কাজী',
    KHALEK: 'খালেক',
    KHALIL: 'খলিল',
    KHOKON: 'খোকন',
    KULSUM: 'কুলসুম',
    LATIF: 'লতিফ',
    LITON: 'লিটন',
    LUTFAR: 'লুৎফর',
    LUTFUR: 'লুৎফুর',
    MAHBUB: 'মাহবুব',
    MAHIM: 'মাহিম',
    MAHMUD: 'মাহমুদ',
    MAJED: 'মাজেদ',
    MALEK: 'মালেক',
    MAMUN: 'মামুন',
    MANIK: 'মানিক',
    MANNAN: 'মান্নান',
    MANSUR: 'মনসুর',
    MARUF: 'মারুফ',
    MASUD: 'মাসুদ',
    MATIN: 'মতিন',
    MAZHARUL: 'মাজহারুল',
    MEHEDI: 'মেহেদী',
    MEHER: 'মেহের',
    MIAH: 'মিয়া',
    MINARA: 'মিনারা',
    MIZANUR: 'মিজানুর',
    MOJIBUR: 'মজিবুর',
    MOKBUL: 'মকবুল',
    MOMEN: 'মোমেন',
    MOMOTAJ: 'মমতাজ',
    MONIR: 'মনির',
    MONIRUL: 'মনিরুল',
    MONJU: 'মনজু',
    MORIOM: 'মরিয়ম',
    MORJINA: 'মর্জিনা',
    MOSAROF: 'মোশারফ',
    MOSHARAF: 'মোশারফ',
    MOSTAFA: 'মোস্তফা',
    MOSTAKIM: 'মোস্তাকিম',
    MOTALEB: 'মোতালেব',
    MOTIUR: 'মতিউর',
    MOZAMMEL: 'মোজাম্মেল',
    MUJIBUR: 'মুজিবুর',
    MUNNI: 'মুন্নি',
    NAHID: 'নাহিদ',
    NAJMUL: 'নাজমুল',
    NASIR: 'নাসির',
    NASRIN: 'নাসরিন',
    NAZRUL: 'নজরুল',
    NEWAZ: 'নেওয়াজ',
    NIPA: 'নিপা',
    NOOR: 'নূর',
    NURUL: 'নুরুল',
    OMAR: 'ওমর',
    OSMAN: 'ওসমান',
    PARVEZ: 'পারভেজ',
    PAUL: 'পাল',
    RABIUL: 'রবিউল',
    RAFIQ: 'রফিক',
    RAFIQUL: 'রফিকুল',
    RAHIM: 'রহিম',
    RAJU: 'রাজু',
    RAKIB: 'রাকিব',
    RANA: 'রানা',
    RASHED: 'রাশেদ',
    RASHID: 'রশিদ',
    RATAN: 'রতন',
    RAYHAN: 'রায়হান',
    REZA: 'রেজা',
    REZAUL: 'রেজাউল',
    RIAD: 'রিয়াদ',
    RINA: 'রিনা',
    RIPON: 'রিপন',
    ROBIUL: 'রবিউল',
    ROHIMA: 'রহিমা',
    ROKEYA: 'রোকেয়া',
    ROMAN: 'রোমান',
    ROUSHAN: 'রওশন',
    ROY: 'রায়',
    RUBEL: 'রুবেল',
    RUHUL: 'রুহুল',
    RUMI: 'রুমি',
    SABINA: 'সাবিনা',
    SADDAM: 'সাদ্দাম',
    SADIA: 'সাদিয়া',
    SAFDAR: 'সফদর',
    SAIFUL: 'সাইফুল',
    SAJED: 'সাজেদ',
    SAKIB: 'সাকিব',
    SALAM: 'সালাম',
    SALEHA: 'সালেহা',
    SALMA: 'সালমা',
    SAMAD: 'সামাদ',
    SANJIDA: 'সানজিদা',
    SARKAR: 'সরকার',
    SARKER: 'সরকার',
    SATTER: 'সাত্তার',
    SATTAR: 'সাত্তার',
    SELI: 'সেলী',
    SELIM: 'সেলিম',
    SEN: 'সেন',
    SHAH: 'শাহ',
    SHAHADAT: 'শাহাদাত',
    SHAHID: 'শহীদ',
    SHAHIDUL: 'শহীদুল',
    SHAHIN: 'শাহীন',
    SHAKIL: 'শাকিল',
    SHAMIM: 'শামীম',
    SHAMSUL: 'শামসুল',
    SHARIF: 'শরিফ',
    SHARMIN: 'শারমিন',
    SHEFALI: 'শেফালী',
    SHILPI: 'শিল্পী',
    SHIRIN: 'শিরিন',
    SHOHAG: 'সোহাগ',
    SHUVO: 'শুভ',
    SIDDIK: 'সিদ্দিক',
    SIDDIQUE: 'সিদ্দিক',
    SIRAJ: 'সিরাজ',
    SIRAJUL: 'সিরাজুল',
    SOHEL: 'সোহেল',
    SOLAIMAN: 'সোলাইমান',
    SONIA: 'সোনিয়া',
    SUBHAN: 'সুবহান',
    SUJON: 'সুজন',
    SULTAN: 'সুলতান',
    SULTANA: 'সুলতানা',
    SUMI: 'সুমি',
    SUMON: 'সুমন',
    TAHER: 'তাহের',
    TAJUL: 'তাজুল',
    TALUKDER: 'তালুকদার',
    TAMANNA: 'তামান্না',
    TANVIR: 'তানভীর',
    TARIQUL: 'তারিকুল',
    TASLIMA: 'তাসলিমা',
    TOFAZZAL: 'তোফাজ্জল',
    TUHIN: 'তুহিন',
    WAHED: 'ওয়াহেদ',
    YASIN: 'ইয়াসিন',
    YOUSUF: 'ইউসুফ',
    ZAHID: 'জাহিদ',
    ZAKARIA: 'জাকারিয়া',
    ZAKIR: 'জাকির',
    ZIA: 'জিয়া',
  };
})();

const EN_CONSONANT_DIGRAPHS: Array<[string, string]> = [
  ['chh', 'ছ'],
  ['sh', 'শ'],
  ['ch', 'চ'],
  ['kh', 'খ'],
  ['gh', 'ঘ'],
  ['jh', 'ঝ'],
  ['th', 'থ'],
  ['dh', 'ধ'],
  ['ph', 'ফ'],
  ['bh', 'ভ'],
  ['ng', 'ং'],
  ['ny', 'ঞ'],
  ['rh', 'ঢ়'],
];

const EN_CONSONANTS: Record<string, string> = {
  b: 'ব',
  c: 'ক',
  d: 'দ',
  f: 'ফ',
  g: 'গ',
  h: 'হ',
  j: 'জ',
  k: 'ক',
  l: 'ল',
  m: 'ম',
  n: 'ন',
  p: 'প',
  q: 'ক',
  r: 'র',
  s: 'স',
  t: 'ত',
  v: 'ভ',
  w: 'ও',
  x: 'ক্স',
  y: 'য়',
  z: 'জ',
};

const EN_VOWEL_SEQUENCES: Array<{ pat: string; indep: string; matra: string }> = [
  { pat: 'ee', indep: 'ঈ', matra: 'ী' },
  { pat: 'oo', indep: 'উ', matra: 'ু' },
  { pat: 'ou', indep: 'ঔ', matra: 'ৌ' },
  { pat: 'ow', indep: 'ও', matra: 'ো' },
  { pat: 'oi', indep: 'ঐ', matra: 'ৈ' },
  { pat: 'ai', indep: 'আই', matra: 'াই' },
  { pat: 'ay', indep: 'আয়', matra: 'ায়' },
  { pat: 'ey', indep: 'এ', matra: 'ে' },
  { pat: 'aa', indep: 'আ', matra: 'া' },
  { pat: 'ia', indep: 'ইয়া', matra: 'িয়া' },
  { pat: 'a', indep: 'আ', matra: 'া' },
  { pat: 'e', indep: 'এ', matra: 'ে' },
  { pat: 'i', indep: 'ই', matra: 'ি' },
  { pat: 'o', indep: 'ও', matra: 'ো' },
  { pat: 'u', indep: 'উ', matra: 'ু' },
];

function transliterateEnglishTokenPhonetic(rawToken: string): string {
  const token = rawToken.toLowerCase().replace(/[^a-z]/g, '');
  if (!token) return '';

  let out = '';
  let i = 0;
  let lastWasConsonant = false;

  while (i < token.length) {
    const rest = token.slice(i);

    // Check vowel sequences
    const vowel = EN_VOWEL_SEQUENCES.find((v) => rest.startsWith(v.pat));
    if (vowel) {
      if (lastWasConsonant) {
        // Inherent 'a' in medial position often needs no 'া' unless at end or doubled
        if (vowel.pat === 'a' && i > 0 && i < token.length - 1) {
          // Keep inherent vowel (no explicit matra) for natural Bangla name flow (e.g. Kamal -> কমল, Hasan -> হাসান handled by lexicon)
        } else {
          out += vowel.matra;
        }
      } else {
        out += vowel.indep;
      }
      i += vowel.pat.length;
      lastWasConsonant = false;
      continue;
    }

    // Check consonant digraphs
    const digraph = EN_CONSONANT_DIGRAPHS.find(([pat]) => rest.startsWith(pat));
    if (digraph) {
      out += digraph[1];
      i += digraph[0].length;
      lastWasConsonant = digraph[0] !== 'ng';
      continue;
    }

    const ch = token[i];
    // Handle double identical consonants (e.g., "ll", "mm", "nn") cleanly
    if (token[i + 1] === ch && EN_CONSONANTS[ch]) {
      const bn = EN_CONSONANTS[ch];
      out += `${bn}্${bn}`;
      i += 2;
      lastWasConsonant = true;
      continue;
    }

    if (EN_CONSONANTS[ch]) {
      if (ch === 'y' && i === 0) {
        out += 'ইয়';
      } else {
        out += EN_CONSONANTS[ch];
      }
      i += 1;
      lastWasConsonant = true;
      continue;
    }

    i += 1;
  }

  return out;
}

/**
 * Transliterates an English Bangladeshi name into natural Bangla script
 * (used for English-only Birth Certificates when Bangla text is absent).
 */
export function transliterateEnglishNameToBangla(englishName: string): string {
  const cleaned = (englishName || '')
    .replace(
      /^(?:Father's Name|Mother's Name|Father|Mother|Name)\s*[:\-]?\s*/i,
      ''
    )
    .replace(/\s+/g, ' ')
    .replace(/[.,;:\s]+$/g, '')
    .trim();
  if (!cleaned) return '';

  return cleaned
    .split(/\s+/)
    .map((token) => {
      const upper = token.toUpperCase();
      const bare = upper.replace(/[.,;:]+$/g, '');
      if (EN_TO_BN_LEXICON[upper]) return EN_TO_BN_LEXICON[upper];
      if (EN_TO_BN_LEXICON[bare]) return EN_TO_BN_LEXICON[bare];
      return transliterateEnglishTokenPhonetic(bare);
    })
    .filter(Boolean)
    .join(' ')
    .trim();
}

/**
 * Computes age in full years from a DD/MM/YYYY date string.
 */
export function computeAgeFromDob(dob: string, now = new Date()): number | null {
  const m = (dob || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > now.getFullYear()) {
    return null;
  }

  let age = now.getFullYear() - year;
  const curMonth = now.getMonth() + 1;
  const curDay = now.getDate();
  if (curMonth < month || (curMonth === month && curDay < day)) {
    age -= 1;
  }
  return age >= 0 ? age : null;
}
