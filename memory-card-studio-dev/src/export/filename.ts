/** Nome file sicuro: toglie accenti e caratteri speciali. Fallback "scheda". */
export const safeFileName = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'scheda';
