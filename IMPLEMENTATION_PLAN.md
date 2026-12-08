# BD DocScan Pro — Implementation Plan

## Locked Requirements (Confirmed in Phase 0)
- **Date Format:** Default two-digit zero-padded `DD/MM/YYYY` (e.g., `13/04/2001`), with an optional compact toggle in the header (`04` vs `4`) if the user wants single-digit on demand.
- **Copy Controls:** Every extracted field has its own prominent **separate Copy button** (`কপি`) with tactile feedback (`✓ কপি হয়েছে`), plus a bottom **Copy All** button (supporting Excel/Sheets TSV or clean line-by-line format).
- **Access Gate:** Optional 4-digit PIN lock controlled via `APP_ACCESS_PIN` in `.env.local` (disabled when empty; ready to enable anytime).
- **Test Fixtures:** 12 real Bangladeshi NID & Birth Registration Certificate photos stored in gitignored `test-fixtures/`.

## Phase 1: Scaffold, Security & API Key Verification
- Initialize Next.js App Router + TypeScript (`strict: true`) + Tailwind CSS + `lucide-react` + `react-easy-crop` + `@google/genai` (latest >= 3.5.0) + `zod` + `vitest`.
- Configure `.gitignore` (strictly excluding `.env*` except `.env.example`, and `test-fixtures/`).
- Verify `GEMINI_API_KEY` (`AQ.` prefix) against `@google/genai` (testing standard Gemini API and Vertex AI mode if applicable) with `gemini-4-hydrogen` (current replacement for deprecated `gemini-2.5-flash`).
- **Gate 1:** `npx tsc --noEmit` & `npm run build` pass cleanly + API key smoke test verified.

## Phase 2: TDD Core Engine & API Routes
- `lib/normalize-bd-doc.ts`: Deterministic Bangla/English digit converter, label & punctuation stripper, multi-format date parser, and validation warning checks (NID 10/13/17 digits, BRC 13/17 digits, 17-digit BRC year-prefix match, DOB regex).
- `lib/gemini-schema.ts`: Structured JSON Schema & Bangladeshi document OCR instructions (handling Smart NID, Old Laminated NID, Digital Bilingual BRC, and Old Boxed Bangla-only BRC + transliteration).
- `lib/ai-provider.ts`: Dual-provider adapter using `@google/genai` (`gemini-4-hydrogen` via Interactions API) + optional OpenAI-compatible fallback (`FALLBACK_API_BASE_URL`).
- `lib/__tests__/normalize-bd-doc.test.ts`: Comprehensive unit tests for all 4 document categories and edge cases.
- `app/api/scan/route.ts` & `app/api/auth/route.ts`: Server-only OCR endpoint with MIME/size checks (`<= 4MB`), optional PIN cookie verification, and clean Bangla errors.
- **Gate 2:** `npm test` 100% green.

## Phase 3: Mobile-First UI/UX & Client Image Pipeline
- `app/layout.tsx` & `globals.css`: `Hind Siliguri`, `Inter`, `JetBrains Mono` fonts, dark/light theme (`next-themes`), mobile PWA viewport/manifest.
- `lib/image-utils.ts`: Client-side HTML5 Canvas crop, 90° rotate, and `< 350KB` (`max 1600px`, JPEG `0.85`) compression.
- `components/CaptureZone.tsx`: Mobile-first Camera (`capture="environment"`), Gallery Upload, Desktop Drag & Drop, and global `Ctrl+V` clipboard paste.
- `components/CropModal.tsx`: `react-easy-crop` with Rotate Left/Right 90°, **ক্রপ করে স্ক্যান করুন**, and **সরাসরি স্ক্যান (Skip Crop)**.
- `components/ResultCard.tsx` & `components/ResultSkeleton.tsx`: Inline editable fields, separate one-tap Copy buttons, `AI Suggested` badge on transliterated `englishName`, live ID digit counter, validation warning banner, collapsible Raw JSON view, and sticky bottom bar.
- `components/HistoryDrawer.tsx` & `components/PinGate.tsx`: `localStorage` last 15 scans + optional PIN overlay.
- `public/manifest.json` & `public/icons/*`: Installable PWA icons & manifest.
- **Gate 3:** `npx tsc --noEmit`, `npm run lint`, and `npm run build` pass with 0 errors.

## Phase 4: Autonomous Browser QA & Real-Fixture Verification Loop
- Start server and run headless browser checks on Mobile (`390x844`) and Desktop (`1280x800`).
- Verify zero console errors, zero hydration warnings, zero horizontal overflow, dark & light modes, crop/rotate workflow, inline edit + clipboard copy, and `localStorage` persistence.
- Test real photos from `test-fixtures/` across all 4 Bangladeshi document types.

## Phase 5: Security Audit & Handover
- Verify `.env.local` and `test-fixtures/` are untracked in `git status`.
- Verify zero `GEMINI_API_KEY` references in client code.
- Re-run `npm test && npm run lint && npm run build`.
- Write concise `README.md` with Vercel deployment guide and deliver Bangla handover summary.
