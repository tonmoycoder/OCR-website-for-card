# BD DocScan Pro

Mobile-first Next.js App Router PWA for scanning Bangladeshi National ID (NID) cards and Birth Registration Certificates (Digital Bilingual & Old Boxed Bangla-only), with smart normalization, inline editing, and one-tap separate copy buttons.

## Features
- **Supports 4 Bangladeshi Document Categories:**
  - Smart NID Card (10-digit spaced IDs, English DOB)
  - Old Laminated / Online NID (13 or 17 digits)
  - Digital Bilingual Birth Registration Certificate (17-digit ID, `DD/MM/YYYY` DOB)
  - Old Boxed Bangla-Only Birth Registration Certificate (boxed Bangla digits & dates + AI-suggested English transliteration badge)
- **Built-in Crop & 90° Rotate (`react-easy-crop`)** + client-side HTML5 Canvas compression (`<= 1600px`, JPEG `< 350KB`).
- **Inline Editable Cards + Separate One-Tap Copy Buttons** for every field + sticky **Copy All** (`Excel` TSV or `Line` format).
- **Zero Server Database:** Images are processed in memory and never stored on the server. Last 15 scans are saved only in browser `localStorage`.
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
