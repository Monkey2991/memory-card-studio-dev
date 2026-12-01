// GENERATO da scripts/extract-from-bundle.mjs dal bundle originale. Non modificare a mano
// senza aggiornare anche lo script (o eliminarlo, se i dati diventano la fonte di verità).
import {
  cardDefaults,
  createDesign,
  decoration,
  iconElement,
  imageElement,
  textElement,
} from './defaults.ts';
import type { TemplateDef } from './types.ts';

// Palette dei template.
const INK = '#3B2A24';
const GOLD = '#C78F56';
const CORAL = '#E06D53';
const SKY = '#6FA8C9';
const SAGE = '#5E8F80';
const ROSE = '#D9668F';
const SUN = '#D4A44C';

export const TEMPLATES: TemplateDef[] = [
  {
    id: 'nascita-benvenuto',
    category: 'nascita',
    name: 'Benvenuto al mondo',
    description: 'Carrozzina, nome e data di nascita',
    recommended: true,
    build: () =>
      createDesign(
        cardDefaults({ border: { enabled: true, width: 1.6, color: SKY, mode: 'rilievo' } }),
        [
          textElement('Benvenuto al mondo', 42.5, 20, 6.5, 'Pacifico', SKY),
          iconElement('baby-carriage', 42.5, 46, 28, SKY),
          textElement('Leonardo', 42.5, 76, 12, 'Fredoka', INK, { relief: 1.4 }),
          textElement('12 marzo 2025', 42.5, 92, 5, 'Nunito', INK),
          decoration('star-four', 14, 14, 7, SUN),
          decoration('star-four', 71, 106, 7, SUN),
          decoration('sparkle', 70, 34, 6, SUN),
        ],
      ),
  },
  {
    id: 'nascita-dati',
    category: 'nascita',
    name: 'Scheda nascita completa',
    description: 'Nome, peso, altezza, data e ora',
    recommended: true,
    build: () =>
      createDesign(
        cardDefaults({
          border: { enabled: false, width: 1.6, color: CORAL, mode: 'rilievo' },
          frame: { style: 'doppia', inset: 3, width: 1, color: CORAL, mode: 'rilievo' },
        }),
        [
          iconElement('piedini', 42.5, 22, 18, CORAL),
          textElement('Sofia', 42.5, 44, 15, 'GreatVibes', CORAL, { relief: 1.4 }),
          textElement(
            'Peso 3,250 kg\nAltezza 50 cm\nNata il 08/06/2025\nalle ore 14:35',
            42.5,
            76,
            4.8,
            'Nunito',
            INK,
            { lineHeight: 1.55 },
          ),
          decoration('heart', 42.5, 103, 7, CORAL),
        ],
      ),
  },
  {
    id: 'nascita-orsetti',
    category: 'nascita',
    name: 'Orsetti, stelline e cuori',
    description: 'Illustrazione tenera per la cameretta',
    build: () =>
      createDesign(
        cardDefaults({
          cornerRadius: 12,
          border: { enabled: true, width: 1.6, color: GOLD, mode: 'rilievo' },
        }),
        [
          iconElement('orsetto', 42.5, 46, 40, GOLD),
          decoration('heart', 18, 22, 8, ROSE, -15),
          decoration('star', 67, 20, 8, SUN, 12),
          decoration('star-four', 70, 70, 6, SUN),
          decoration('heart', 15, 70, 6, ROSE, 10),
          textElement('Tommaso', 42.5, 88, 11, 'Fredoka', INK),
          textElement('02 · 02 · 2025', 42.5, 103, 4.5, 'Nunito', INK, { letterSpacing: 0.08 }),
        ],
      ),
  },
  {
    id: 'nascita-minimal',
    category: 'nascita',
    name: 'Nascita minimalista',
    description: 'Pochi elementi, tanta eleganza',
    build: () =>
      createDesign(
        cardDefaults({
          preset: '70x100',
          width: 70,
          height: 100,
          cornerRadius: 3,
          border: { enabled: false, width: 1.2, color: INK, mode: 'rilievo' },
          frame: { style: 'semplice', inset: 4, width: 0.8, color: INK, mode: 'rilievo' },
        }),
        [
          textElement('Emma', 35, 42, 12, 'Cinzel', INK),
          textElement('21 . 04 . 2025', 35, 58, 4.5, 'Nunito', INK, { letterSpacing: 0.1 }),
          textElement('3,1 kg  ·  49 cm', 35, 66, 4, 'Nunito', INK),
          decoration('feather', 35, 80, 8, INK, 30),
        ],
      ),
  },
  {
    id: 'matrimonio-sposi',
    category: 'matrimonio',
    name: 'Nomi degli sposi',
    description: "Anelli, data e frase d'amore",
    recommended: true,
    build: () =>
      createDesign(
        cardDefaults({
          border: { enabled: false, width: 1.6, color: SUN, mode: 'rilievo' },
          frame: { style: 'doppia', inset: 3, width: 1, color: SUN, mode: 'rilievo' },
        }),
        [
          iconElement('anelli', 42.5, 32, 28, SUN),
          textElement('Giulia & Marco', 42.5, 60, 11, 'GreatVibes', INK, { relief: 1.3 }),
          textElement('14 settembre 2025', 42.5, 76, 5, 'Nunito', INK),
          textElement('Oggi, domani, per sempre', 42.5, 92, 5.5, 'DancingScript', SUN),
          decoration('flower', 18, 106, 7, ROSE),
          decoration('flower', 67, 106, 7, ROSE),
        ],
      ),
  },
  {
    id: 'matrimonio-floreale',
    category: 'matrimonio',
    name: 'Partecipazione floreale',
    description: 'Formato orizzontale con fiori di loto',
    build: () =>
      createDesign(
        cardDefaults({
          preset: '85x120',
          width: 120,
          height: 85,
          cornerRadius: 5,
          border: { enabled: true, width: 1.4, color: ROSE, mode: 'rilievo' },
        }),
        [
          iconElement('flower-lotus', 28, 34, 28, ROSE),
          decoration('leaf', 18, 62, 9, SAGE, -30),
          decoration('leaf', 38, 62, 9, SAGE, 30),
          textElement('Anna\n&\nLuca', 80, 36, 9, 'PlayfairDisplay', INK, { lineHeight: 1.1 }),
          textElement('Sposi · 7 giugno 2025', 80, 68, 4.5, 'Nunito', INK),
        ],
      ),
  },
  {
    id: 'casa-famiglia',
    category: 'casa',
    name: 'Casa dolce casa',
    description: 'Nome della famiglia, casa stilizzata e indirizzo',
    recommended: true,
    build: () =>
      createDesign(
        cardDefaults({ border: { enabled: true, width: 1.6, color: SAGE, mode: 'rilievo' } }),
        [
          iconElement('house', 42.5, 38, 34, SAGE),
          textElement('Famiglia Rossi', 42.5, 70, 9, 'Lobster', INK, { relief: 1.3 }),
          textElement('Casa dolce casa', 42.5, 84, 6, 'DancingScript', SAGE),
          textElement('Via dei Fiori 12 · 2025', 42.5, 98, 4, 'Nunito', INK),
          decoration('key', 70, 14, 8, SUN, 45),
        ],
      ),
  },
  {
    id: 'casa-chiavi',
    category: 'casa',
    name: 'Le chiavi di casa',
    description: 'Benvenuti nella nuova casa',
    build: () =>
      createDesign(
        cardDefaults({
          preset: '70x100',
          width: 70,
          height: 100,
          cornerRadius: 8,
          border: { enabled: true, width: 1.4, color: GOLD, mode: 'rilievo' },
          frame: { style: 'angoli', inset: 5, width: 1, color: GOLD, mode: 'rilievo' },
        }),
        [
          iconElement('key', 35, 34, 26, GOLD, { rotation: -45 }),
          textElement('Benvenuti', 35, 62, 8, 'Pacifico', INK),
          textElement('01 . 10 . 2025', 35, 78, 4.5, 'Nunito', INK, { letterSpacing: 0.08 }),
        ],
      ),
  },
  {
    id: 'animali-zampette',
    category: 'animali',
    name: 'Zampette e cuore',
    description: 'Nome del tuo cucciolo e data di adozione',
    recommended: true,
    build: () =>
      createDesign(
        cardDefaults({ border: { enabled: true, width: 1.6, color: GOLD, mode: 'rilievo' } }),
        [
          iconElement('dog', 42.5, 42, 34, GOLD),
          decoration('paw-print', 16, 16, 8, GOLD, -20),
          decoration('paw-print', 26, 24, 6, GOLD, -10),
          decoration('paw-print', 68, 102, 8, GOLD, 20),
          decoration('bone', 18, 104, 8, INK, 30),
          textElement('Luna', 42.5, 76, 14, 'Fredoka', INK, { relief: 1.4 }),
          textElement('Adottata il 3 maggio 2024', 42.5, 92, 4.4, 'Nunito', INK),
        ],
      ),
  },
  {
    id: 'animali-foto',
    category: 'animali',
    name: 'Foto del mio amico',
    description: 'Spazio per una fotografia, nome e date',
    build: () =>
      createDesign(
        cardDefaults({ border: { enabled: true, width: 1.6, color: INK, mode: 'rilievo' } }),
        [
          imageElement(42.5, 40, 56, 50, { shape: 'circle' }),
          textElement('Micio', 42.5, 80, 11, 'Pacifico', INK),
          textElement('2012 – 2025 · Per sempre nel cuore', 42.5, 96, 3.8, 'Nunito', INK),
          decoration('cat', 72, 106, 9, GOLD),
          decoration('paw-print', 13, 106, 7, GOLD),
        ],
      ),
  },
  {
    id: 'amore-cuori',
    category: 'amore',
    name: 'Il nostro cuore',
    description: 'Iniziali nel cuore, data e dedica',
    recommended: true,
    build: () =>
      createDesign(
        cardDefaults({ border: { enabled: true, width: 1.6, color: ROSE, mode: 'rilievo' } }),
        [
          iconElement('heart', 42.5, 46, 48, ROSE),
          textElement('S + D', 42.5, 44, 9, 'Pacifico', '#FFFFFF', { relief: 1.6 }),
          textElement('14 febbraio 2025', 42.5, 84, 5, 'Nunito', INK),
          textElement('Ti amo ogni giorno di più', 42.5, 98, 6, 'DancingScript', ROSE),
        ],
      ),
  },
  {
    id: 'amore-infinito',
    category: 'amore',
    name: 'Per sempre',
    description: "Formato tascabile con simbolo dell'infinito",
    build: () =>
      createDesign(
        cardDefaults({
          preset: '54x86',
          width: 54,
          height: 86,
          cornerRadius: 4,
          border: { enabled: true, width: 1.2, color: ROSE, mode: 'rilievo' },
        }),
        [
          iconElement('infinity', 27, 26, 30, ROSE),
          textElement('Per sempre', 27, 48, 9, 'GreatVibes', INK),
          textElement('Chiara & Paolo', 27, 62, 4.5, 'Nunito', INK),
          textElement('10.10.2020', 27, 71, 4, 'Nunito', INK),
        ],
      ),
  },
  {
    id: 'inaugurazione-negozio',
    category: 'inaugurazioni',
    name: 'Grande apertura',
    description: "Nome dell'attività, data e messaggio",
    recommended: true,
    build: () =>
      createDesign(
        cardDefaults({
          border: { enabled: false, width: 1.6, color: INK, mode: 'rilievo' },
          frame: { style: 'angoli', inset: 4, width: 1.2, color: '#7A67C9', mode: 'rilievo' },
        }),
        [
          iconElement('storefront', 42.5, 36, 30, '#7A67C9'),
          textElement('Bottega Verde', 42.5, 64, 10, 'Lobster', INK, { relief: 1.3 }),
          textElement('Grande apertura', 42.5, 78, 5, 'Nunito', INK, { letterSpacing: 0.06 }),
          textElement('Sabato 10 maggio 2025', 42.5, 88, 4.4, 'Nunito', INK),
          decoration('confetti', 70, 104, 9, SUN),
          decoration('sparkle', 15, 104, 6, SUN),
        ],
      ),
  },
  {
    id: 'inaugurazione-logo',
    category: 'inaugurazioni',
    name: 'Targa con logo',
    description: 'Carica il logo e vettorializzalo in rilievo',
    build: () =>
      createDesign(
        cardDefaults({
          preset: '100x150',
          width: 150,
          height: 100,
          cornerRadius: 5,
          border: { enabled: true, width: 1.8, color: INK, mode: 'rilievo' },
        }),
        [
          imageElement(38, 50, 50, 50, { shape: 'rounded', name: 'Logo' }),
          textElement('Studio Aurora', 104, 38, 10, 'PlayfairDisplay', INK),
          textElement('Inaugurazione · 3 marzo 2025', 104, 54, 4.6, 'Nunito', INK),
          textElement('Grazie a tutti voi!', 104, 70, 7, 'DancingScript', '#7A67C9'),
        ],
      ),
  },
  {
    id: 'eventi-laurea',
    category: 'eventi',
    name: 'Laurea',
    description: 'Tocco, nome del laureato e corso di studi',
    recommended: true,
    build: () =>
      createDesign(
        cardDefaults({
          border: { enabled: false, width: 1.6, color: INK, mode: 'rilievo' },
          frame: { style: 'doppia', inset: 3, width: 1, color: '#B23A3A', mode: 'rilievo' },
        }),
        [
          iconElement('graduation-cap', 42.5, 34, 30, '#B23A3A'),
          textElement('Dott.ssa\nMartina Bianchi', 42.5, 64, 6.5, 'PlayfairDisplay', INK, {
            lineHeight: 1.2,
          }),
          textElement('Laurea in Architettura', 42.5, 84, 4.5, 'Nunito', INK),
          textElement('18 luglio 2025', 42.5, 94, 4.5, 'Nunito', INK),
          decoration('star', 42.5, 106, 6, SUN),
        ],
      ),
  },
  {
    id: 'eventi-compleanno',
    category: 'eventi',
    name: 'Buon compleanno',
    description: 'Torta, palloncini e coriandoli',
    build: () =>
      createDesign(
        cardDefaults({
          cornerRadius: 10,
          border: { enabled: true, width: 1.6, color: CORAL, mode: 'rilievo' },
          frame: { style: 'punti', inset: 5, width: 0.7, color: SUN, mode: 'rilievo' },
        }),
        [
          iconElement('cake', 42.5, 40, 30, CORAL),
          textElement('Buon 50° compleanno', 42.5, 68, 6.5, 'Pacifico', INK),
          textElement('Roberto', 42.5, 86, 11, 'Fredoka', CORAL, { relief: 1.3 }),
          decoration('balloon', 18, 26, 10, SKY, -12),
          decoration('balloon', 67, 26, 10, ROSE, 12),
        ],
      ),
  },
];
