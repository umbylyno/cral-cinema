// Estrattori dei dati biglietto dal testo di una pagina PDF.
//
// Ogni catena ha un profilo: il formato dei PDF cambia da catena a catena,
// quindi le regole per trovare codice voucher, progressivo, scadenza e PIN
// stanno qui, una funzione per profilo. L'estrazione propone, l'admin
// conferma in anteprima: per questo ogni risultato porta con sé gli avvisi
// (warnings) da mostrare prima della conferma.
//
// Questo modulo è logica pura (niente pdf.js): riceve gli item di testo di
// una pagina con le loro coordinate, così è testabile anche fuori dal browser.

export type TextItem = { str: string; x: number; y: number };

export type ExtractedTicket = {
  voucherCode: string;
  progressivo: string;
  pin: string;
  /** Data ISO yyyy-mm-dd, vuota se non trovata. */
  expiryDate: string;
  warnings: string[];
};

export const EXTRACTOR_PROFILES = [
  { key: 'stella-film', label: 'Stella Film (Happy Maxicinema / Modernissimo)' },
  { key: 'generico', label: 'Generico (da verificare in anteprima)' },
] as const;

export type ExtractorProfile = (typeof EXTRACTOR_PROFILES)[number]['key'];

// Un codice voucher plausibile: almeno 10 caratteri alfanumerici con sia
// lettere sia cifre (esclude parole lunghe e numeri puri come i progressivi).
const CODE_CANDIDATE = /^(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9]{10,}$/;

function codeCandidates(items: TextItem[]): string[] {
  const found: string[] = [];
  for (const item of items) {
    for (const token of item.str.split(/\s+/)) {
      if (CODE_CANDIDATE.test(token)) found.push(token);
    }
  }
  return found;
}

function parseItalianDate(text: string): string {
  const match = text.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (!match) {
    const iso = text.match(/(\d{4})-(\d{2})-(\d{2})/);
    return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : '';
  }
  const [, d, m, y] = match;
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

// Valore stampato a destra di un'etichetta, sulla stessa riga.
function valueRightOfLabel(items: TextItem[], label: string): string {
  const labelItem = items.find(
    (i) => i.str.trim().toLowerCase() === label.toLowerCase(),
  );
  if (!labelItem) return '';
  const right = items
    .filter(
      (i) =>
        i.str.trim() !== '' &&
        Math.abs(i.y - labelItem.y) <= 4 &&
        i.x > labelItem.x,
    )
    .sort((a, b) => a.x - b.x);
  return right[0]?.str.trim() ?? '';
}

function joinedText(items: TextItem[]): string {
  return items.map((i) => i.str).join(' ');
}

// Valore stampato sotto un'etichetta: item non vuoto nella stessa colonna
// (x vicino) e più in basso (y minore, origine in basso a sinistra).
function valueBelowLabel(
  items: TextItem[],
  label: string,
  xTolerance: number,
): string {
  const labelItem = items.find((i) => i.str.trim().toUpperCase() === label);
  if (!labelItem) return '';
  const below = items
    .filter(
      (i) =>
        i.str.trim() !== '' &&
        i.y < labelItem.y - 2 &&
        // Il valore sta subito sotto l'etichetta: senza questo limite si
        // finisce per pescare elementi lontani nella stessa colonna
        // (es. la seconda stampa del codice voucher sotto la colonna PIN).
        i.y > labelItem.y - 60 &&
        Math.abs(i.x - labelItem.x) <= xTolerance,
    )
    .sort((a, b) => b.y - a.y);
  return below[0]?.str.trim() ?? '';
}

function extractStellaFilm(items: TextItem[]): ExtractedTicket {
  const warnings: string[] = [];
  const text = joinedText(items);

  // Il codice voucher è stampato due volte: dopo "CODICE VOUCHER:" e in
  // basso a destra. Devono coincidere.
  const candidates = codeCandidates(items);
  const voucherCode = candidates[0] ?? '';
  if (!voucherCode) warnings.push('Codice voucher non trovato.');
  const distinct = [...new Set(candidates)];
  if (distinct.length > 1) {
    warnings.push('I codici stampati sulla pagina non coincidono: verifica.');
  }

  // "valido fino al: GG-MM-AAAA"
  let expiryDate = parseItalianDate(valueRightOfLabel(items, 'valido fino al:'));
  if (!expiryDate) {
    const expiryMatch = text.match(/valido fino al:?\s*(\d{1,2}[-/]\d{1,2}[-/]\d{4})/i);
    if (expiryMatch) expiryDate = parseItalianDate(expiryMatch[1]);
  }
  if (!expiryDate) warnings.push('Scadenza non trovata.');

  // PROGRESSIVO e PIN sono due colonne affiancate: il valore sta sotto
  // l'etichetta, nella stessa colonna.
  const progressivoRaw = valueBelowLabel(items, 'PROGRESSIVO', 60);
  const progressivo = /^\d+$/.test(progressivoRaw) ? progressivoRaw : '';
  if (!progressivo) warnings.push('Progressivo non trovato.');

  const pinRaw = valueBelowLabel(items, 'PIN', 60);
  const pin =
    pinRaw && pinRaw !== progressivoRaw && !CODE_CANDIDATE.test(pinRaw)
      ? pinRaw
      : '';

  return { voucherCode, progressivo, pin, expiryDate, warnings };
}

function extractGenerico(items: TextItem[]): ExtractedTicket {
  const warnings: string[] = [];
  const text = joinedText(items);

  const candidates = codeCandidates(items);
  const voucherCode = candidates[0] ?? '';
  if (!voucherCode) warnings.push('Codice voucher non trovato: inseriscilo a mano.');
  if (new Set(candidates).size > 1) {
    warnings.push('Più codici candidati sulla pagina: verifica quello giusto.');
  }

  const expiryDate = parseItalianDate(text);
  if (!expiryDate) warnings.push('Scadenza non trovata: inseriscila a mano.');

  const progressivoMatch = text.match(
    /(?:progressivo|seriale|n\.?\s*biglietto)\D{0,15}?(\d{3,})/i,
  );
  const progressivoBelow = valueBelowLabel(items, 'PROGRESSIVO', 60);
  const progressivo =
    progressivoMatch?.[1] ??
    (/^\d+$/.test(progressivoBelow) ? progressivoBelow : '');

  const pinRaw = valueBelowLabel(items, 'PIN', 80);
  const pin = pinRaw && !CODE_CANDIDATE.test(pinRaw) ? pinRaw : '';

  return { voucherCode, progressivo, pin, expiryDate, warnings };
}

export function extractTicket(
  profile: string,
  items: TextItem[],
): ExtractedTicket {
  return profile === 'stella-film'
    ? extractStellaFilm(items)
    : extractGenerico(items);
}
