# BD DocScan Pro (v4.0 • Family Batch BD OCR)

Mobile-first Next.js App Router PWA for batch scanning Bangladeshi National ID (NID) cards and Birth Registration Certificates (Digital Bilingual & Old Boxed Bangla-only) for entire families, with zero-hallucination Gemini Vision extraction, boxed BRC precision, inline editing, and one-click family Excel TSV export.

## Features
- **Supports 4 Bangladeshi Document Categories:**
  - Smart NID Card (10-digit spaced IDs, English DOB)
  - Old Laminated / Online NID (13 or 17 digits)
  - Digital Bilingual Birth Registration Certificate (17-digit ID, `DD/MM/YYYY` DOB)
  - Old Boxed Bangla-Only Birth Registration Certificate (box-by-box `boxedDigitsSpaced` reconciliation + 17-digit 3-part segment validation + optional 1-tap Begampur `1812323` manual assist)
- **Multi-Card Family Batch Queue (`concurrency = 2`):**
  - Multi-file gallery picker, continuous camera capture (`ক্যামেরা: পরবর্তী সদস্য`), drag-and-drop, and `Ctrl+V` clipboard paste.
  - Staging Strip with per-card `পিতা-মাতার ইংরেজি` toggle (default OFF), staging crop/rotate (`react-easy-crop`), and EXIF-aware JPEG compression (`<= 1600px`, `0.92` quality).
- **Serial Stacked Member Result Blocks (`সদস্য #১`, `সদস্য #২`, ...):**
  - Thumbnail zoom modal, Deep Re-Scan, Crop & Re-Scan, inline-editable fields (`ALL CAPS` English enforcement), zero-API local parent transliteration (`+ পিতা-মাতার ইংরেজি দেখান`), copy tracker, and sticky **পুরো পরিবার কপি TSV** export.
- **Zero Server Database:** Images are processed in memory and never stored on the server. Batch state and the last 15 scans are stored locally in browser `localStorage`.
- **Optional 4-Digit PIN Gate:** Set `APP_ACCESS_PIN` in `.env.local` or Vercel Environment Variables to protect your API quota.

## Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` and set your `GEMINI_API_KEY`:
   ```bash
   cp .env.example .env.local
   ```
3. Run tests and development server:
   ```bash
   npm test
   npm run dev
   ```

## Deploy to Vercel

1. Push this repository to GitHub (`.env.local` and `test-fixtures/` are strictly gitignored).
2. Import the repository in [Vercel](https://vercel.com/new).
3. Under **Environment Variables**, add:
   - `GEMINI_API_KEYS` = comma-separated Gemini API keys for automatic free-tier quota rotation (or single `GEMINI_API_KEY`)
   - `OCR_SPACE_API_KEY` = *(optional)* free cloud OCR backup key (`ocr.space`)
   - `APP_ACCESS_PIN` = *(optional)* 4-digit PIN to lock scanner access
4. Deploy.
