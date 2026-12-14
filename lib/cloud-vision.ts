import { redactSecrets } from './api-keys';
import {
  cleanNameField,
  normalizeDob,
  normalizeExtractedData,
  normalizeIdNumber,
  toEnglishDigits,
  type ExtractedPersonData,
} from './normalize-bd-doc';

export interface CloudVisionResult {
  data: ExtractedPersonData;
  elapsedMs: number;
}

function parseCloudVisionDocumentText(
  fullText: string,
  padZero = true,
  includeParentEnglish = false
): ExtractedPersonData | null {
  if (!fullText.trim()) return null;

  const lines = fullText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const normalizedDigitsText = toEnglishDigits(fullText);

  const idMatches = normalizedDigitsText.match(/\b\d[\d\s\-|]{8,24}\d\b/g) ?? [];
  const candidateIds = idMatches
    .map((s) => normalizeIdNumber(s))
    .filter((d) => [10, 13, 17].includes(d.length));
  const idNumber =
    candidateIds.find((d) => d.length === 17) ??
    candidateIds.find((d) => d.length === 13) ??
    candidateIds.find((d) => d.length === 10) ??
    '';

  const dobMatch =
    normalizedDigitsText.match(
      /\b(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}|\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4})\b/i
    )?.[1] ?? '';
  const dob = dobMatch ? normalizeDob(dobMatch, padZero) : '';

  const hasBangla = (s: string) => /[\u0980-\u09FF]/.test(s);

  let banglaName = '';
  let englishName = '';
  let fatherNameBangla = '';
  let fatherNameEnglish = '';
  let motherNameBangla = '';
  let motherNameEnglish = '';

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const next = lines[i + 1] ?? '';

    if (!banglaName && /^(?:নাম|Name)\s*[:ঃ\-]?/i.test(line)) {
      const val = cleanNameField(line) || cleanNameField(next);
      if (val && hasBangla(val)) banglaName = val;
    }
    if (!englishName && /^Name\s*[:ঃ\-]?/i.test(line)) {
      const val = cleanNameField(line) || cleanNameField(next);
      if (val && !hasBangla(val)) englishName = val;
    }
    if (!fatherNameBangla && /^(?:পিতার নাম|পিতা)\s*[:ঃ\-]?/.test(line)) {
      const val = cleanNameField(line) || cleanNameField(next);
      if (val && hasBangla(val)) fatherNameBangla = val;
    }
    if (!fatherNameEnglish && /^Father(?:'s Name)?\s*[:ঃ\-]?/i.test(line)) {
      const val = cleanNameField(line) || cleanNameField(next);
      if (val && !hasBangla(val)) fatherNameEnglish = val;
    }
    if (!motherNameBangla && /^(?:মাতার নাম|মাতা)\s*[:ঃ\-]?/.test(line)) {
      const val = cleanNameField(line) || cleanNameField(next);
      if (val && hasBangla(val)) motherNameBangla = val;
    }
    if (!motherNameEnglish && /^Mother(?:'s Name)?\s*[:ঃ\-]?/i.test(line)) {
      const val = cleanNameField(line) || cleanNameField(next);
      if (val && !hasBangla(val)) motherNameEnglish = val;
    }
  }

  if (!banglaName && !englishName && !idNumber) {
    return null;
  }

  const documentType =
    idNumber.length === 17 && !/NID|National ID/i.test(fullText)
      ? /Birth Registration/i.test(fullText)
        ? 'BIRTH_CERT_DIGITAL'
        : 'BIRTH_CERT_OLD'
      : idNumber.length === 10 || /NID|National ID/i.test(fullText)
        ? 'NID'
        : 'UNKNOWN';

  const unionMatch =
    lines.find((l) => /ইউনিয়ন\s*পরিষদ|Union\s*Parishad|বেগমপুর|begampur/i.test(l)) ?? '';

  return normalizeExtractedData(
    {
      documentType,
      unionName: unionMatch,
      banglaName,
      englishName,
      isEnglishNameGenerated: !englishName && Boolean(banglaName),
      fatherNameBangla,
      fatherNameEnglish,
      isFatherEnglishGenerated: !fatherNameEnglish && Boolean(fatherNameBangla),
      motherNameBangla,
      motherNameEnglish,
      isMotherEnglishGenerated: !motherNameEnglish && Boolean(motherNameBangla),
      dob,
      idNumber,
    },
    { padZero, includeParentEnglish }
  );
}

/**
 * Optional Google Cloud Vision DOCUMENT_TEXT_DETECTION booster (~0.7s, literal Google Lens engine).
 */
export async function extractWithGoogleCloudVision(
  base64Image: string,
  padZero = true,
  includeParentEnglish = false
): Promise<CloudVisionResult | null> {
  const visionKey = process.env.GOOGLE_CLOUD_VISION_API_KEY?.trim();
  if (!visionKey) return null;

  const t0 = Date.now();
  let res: Response;
  try {
    res = await fetch(
      `https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(visionKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: [
            {
              image: { content: base64Image },
              features: [{ type: 'DOCUMENT_TEXT_DETECTION' }],
              imageContext: { languageHints: ['bn', 'en'] },
            },
          ],
        }),
      }
    );
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    throw new Error(redactSecrets(rawMsg, visionKey));
  }

  if (!res.ok) return null;
  const json = (await res.json()) as {
    responses?: Array<{
      fullTextAnnotation?: { text?: string };
    }>;
  };
  const fullText = json.responses?.[0]?.fullTextAnnotation?.text ?? '';
  const parsed = parseCloudVisionDocumentText(fullText, padZero, includeParentEnglish);
  if (!parsed) return null;

  return {
    data: parsed,
    elapsedMs: Date.now() - t0,
  };
}
