export interface AmsSlot {
  /** Numero dello slot (1, 2, 3, …) nell'ordine in cui compare il colore. */
  slot: number;
  /** Colore in maiuscolo, es. "#6FA8C9". */
  color: string;
  /** Nomi delle parti che usano questo colore. */
  parts: string[];
}

/** Numero di filamenti gestiti da un AMS lite (Bambu Lab A1). */
export const AMS_SLOTS_AVAILABLE = 4;

/** Raggruppa le parti per colore: ogni colore distinto è un filamento da caricare. */
export function assignSlots(parts: { name: string; color: string }[]): {
  slotBy: Map<string, number>;
  slots: AmsSlot[];
} {
  const slotBy = new Map<string, number>();
  const slots: AmsSlot[] = [];
  for (const part of parts) {
    const color = part.color.toUpperCase();
    let slot = slotBy.get(color);
    if (slot === undefined) {
      slot = slotBy.size + 1;
      slotBy.set(color, slot);
      slots.push({ slot, color, parts: [] });
    }
    slots[slot - 1]!.parts.push(part.name);
  }
  return { slotBy, slots };
}

export const amsWarning = (slots: AmsSlot[]): string | null =>
  slots.length > AMS_SLOTS_AVAILABLE
    ? `Usi ${slots.length} colori: l'AMS lite della A1 ne gestisce ${AMS_SLOTS_AVAILABLE}.`
    : null;
