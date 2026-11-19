/** Retained adapter for legacy card renderers; platform cards return in a later phase. */
export class CardDataManager {
  private static instance = new CardDataManager();
  static getInstance(): CardDataManager { return this.instance; }
  restoreCard(html: string): string { return html; }
  cleanup(): void { /* No remote card state in the local core. */ }
}
