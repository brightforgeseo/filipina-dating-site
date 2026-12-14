import details from './legal.json';

// Read-only view of src/config/legal.json, the single place these are set.
const clean = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export const LEGAL = {
  companyName: clean(details.companyName),
  registeredAddress: clean(details.registeredAddress),
  governingLaw: clean(details.governingLaw),
};

export const LEGAL_PLACEHOLDERS = {
  companyName: '[Company name to be confirmed]',
  registeredAddress: '[Registered address to be confirmed]',
  governingLaw: '[governing law to be confirmed]',
} as const;

export type LegalField = keyof typeof LEGAL_PLACEHOLDERS;

export const missingLegalFields = (): LegalField[] =>
  (Object.keys(LEGAL_PLACEHOLDERS) as LegalField[]).filter((k) => !LEGAL[k]);
