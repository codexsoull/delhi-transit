/**
 * Pure TypeScript display formatters for Delhi Transit station gates & metro lines.
 *
 * Kept free of React Native / Expo imports and `@/` aliases so tests run in Node CI.
 */

const PRESERVED_ACRONYMS = new Set([
  'GT',
  'AIIMS',
  'ISBT',
  'DTC',
  'NH',
  'IGI',
  'IIT',
  'DU',
  'NSUT',
  'DMRC',
  'NCR',
  'DLF',
  'CP',
  'ITO',
  'G.B',
  'G.B.',
  'II',
  'III',
  'IV',
  'VI',
  'VII',
  'VIII',
  'IX',
  'XI',
  'XII',
]);

function titleCaseWord(word: string): string {
  const upper = word.toUpperCase();
  if (PRESERVED_ACRONYMS.has(upper) || /^[A-Z]\.(?:[A-Z]\.)+$/.test(upper)) {
    return upper;
  }
  const ordinalMatch = /^(\d+)(ST|ND|RD|TH)$/i.exec(word);
  if (ordinalMatch) {
    return `${ordinalMatch[1]}${ordinalMatch[2]!.toLowerCase()}`;
  }
  if (/^[A-Z]$/.test(upper)) {
    return upper;
  }
  return upper.charAt(0) + upper.slice(1).toLowerCase();
}

/**
 * Formats noisy ALL-CAPS Excel gate landmark descriptions (e.g.
 * `"GT ROAD, NORTH EAST DELHI"`, `"G.B.PANT HOSPITAL"`) into readable Title Case
 * while preserving Delhi transit acronyms intact.
 */
export function formatGateLandmark(raw: string | null | undefined): string {
  if (typeof raw !== 'string') {
    return '';
  }
  const collapsed = raw
    .trim()
    .replace(/\s+/g, ' ')
    // Separate glued multi-dot acronyms such as "G.B.PANT" -> "G.B. PANT"
    .replace(/((?:[A-Za-z]\.){2,})([A-Za-z])/g, '$1 $2');

  if (!collapsed) {
    return '';
  }

  // Preserve already curated mixed-case landmarks (only normalize spacing/glued dots)
  const isAllCaps = !/[a-z]/.test(collapsed) && /[A-Z]/.test(collapsed);
  if (!isAllCaps) {
    return collapsed;
  }

  return collapsed.replace(
    /[A-Z0-9]+(?:\.[A-Z0-9]+)*\.?/g,
    (token) => {
      // Keep trailing dot if part of dotted acronym like "G.B."
      if (token.endsWith('.') && PRESERVED_ACRONYMS.has(token.toUpperCase())) {
        return token.toUpperCase();
      }
      const hasTrailingDot = token.endsWith('.');
      const core = hasTrailingDot ? token.slice(0, -1) : token;
      const formatted = titleCaseWord(core);
      return hasTrailingDot ? `${formatted}.` : formatted;
    },
  );
}

/**
 * Standardizes metro line display labels to clean Title Case (`Violet Line`,
 * `Blue Line`, `Airport Express`, `Rapid Metro`) regardless of raw snapshot casing.
 */
export function formatMetroLineName(
  lineCode: string | null | undefined,
  lineId?: string | null,
): string {
  const combined = `${lineCode ?? ''} ${lineId ?? ''}`.toLowerCase();
  if (combined.includes('airport') || combined.includes('orange')) {
    return 'Airport Express';
  }
  if (combined.includes('rapid')) {
    return 'Rapid Metro';
  }

  const rawCode = (lineCode ?? '').trim();
  if (!rawCode) {
    return lineId?.trim() || 'Transit Line';
  }

  const words = rawCode
    .replace(/[_-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && w.toLowerCase() !== 'line')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());

  if (words.length === 0) {
    return 'Transit Line';
  }
  return `${words.join(' ')} Line`;
}

/**
 * Formats compact line pill / filter chip names in consistent Title Case
 * (`Blue`, `Green`, `Grey`, `Rapid Metro`, `Airport Express`).
 */
export function formatMetroLineShortLabel(
  lineCode: string | null | undefined,
  lineId?: string | null,
): string {
  const combined = `${lineCode ?? ''} ${lineId ?? ''}`.toLowerCase();
  if (combined.includes('airport') || combined.includes('orange')) {
    return 'Airport Express';
  }
  if (combined.includes('rapid')) {
    return 'Rapid Metro';
  }

  const rawCode = (lineCode ?? '').trim();
  if (!rawCode) {
    return lineId?.trim() || 'Transit';
  }

  const words = rawCode
    .replace(/[_-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && w.toLowerCase() !== 'line')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());

  return words.length > 0 ? words.join(' ') : 'Transit';
}
