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
