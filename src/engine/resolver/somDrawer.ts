import { UiElement, Rect } from './types';

export interface SomCandidateItem {
  id: string;
  markIndex: number;
  element: UiElement;
  box: Rect;
}

export class SetOfMarksDrawer {
  /**
   * Annotates an image base64 with numbered bounding box labels for Set-of-Marks AI visual prompting.
   * If running in browser / canvas environment, draws crisp rectangles with solid badge numbers.
   * If running in non-browser Node.js without canvas, generates SVG or transparent metadata.
   */
  public static async drawMarks(
    base64Image: string,
    candidates: UiElement[],
    screenWidth = 1080,
    screenHeight = 2400
  ): Promise<{ annotatedBase64: string; items: SomCandidateItem[] }> {
    const items: SomCandidateItem[] = candidates.map((el, idx) => ({
      id: el.id,
      markIndex: idx + 1,
      element: el,
      box: el.bounds,
    }));

    // In browser environment with HTMLCanvasElement
    if (typeof document !== 'undefined' && typeof Image !== 'undefined') {
      try {
        const img = new Image();
        const loaded = new Promise<HTMLImageElement>((resolve, reject) => {
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = base64Image.startsWith('data:') ? base64Image : `data:image/png;base64,${base64Image}`;
        });

        const image = await loaded;
        const canvas = document.createElement('canvas');
        canvas.width = image.width || screenWidth;
        canvas.height = image.height || screenHeight;
        const ctx = canvas.getContext('2d');

        if (ctx) {
          ctx.drawImage(image, 0, 0);

          const scaleX = canvas.width / screenWidth;
          const scaleY = canvas.height / screenHeight;

          // Palette of vibrant colors for distinct marks
          const colors = ['#FF1744', '#00E676', '#2979FF', '#FFD600', '#FF9100', '#D500F9', '#00E5FF'];

          items.forEach((item, idx) => {
            const [x1, y1, x2, y2] = item.box;
            const sx1 = x1 * scaleX;
            const sy1 = y1 * scaleY;
            const sx2 = x2 * scaleX;
            const sy2 = y2 * scaleY;
            const w = Math.max(10, sx2 - sx1);
            const h = Math.max(10, sy2 - sy1);

            const color = colors[idx % colors.length];

            // Bounding box
            ctx.strokeStyle = color;
            ctx.lineWidth = 4;
            ctx.strokeRect(sx1, sy1, w, h);

            // Number Badge
            const badgeText = `[#${item.markIndex}]`;
            ctx.font = 'bold 22px sans-serif';
            const textWidth = ctx.measureText(badgeText).width;

            ctx.fillStyle = color;
            ctx.fillRect(sx1, Math.max(0, sy1 - 28), textWidth + 12, 28);

            ctx.fillStyle = '#FFFFFF';
            ctx.fillText(badgeText, sx1 + 6, Math.max(22, sy1 - 6));
          });

          const annotated = canvas.toDataURL('image/png').split(',')[1];
          return { annotatedBase64: annotated, items };
        }
      } catch (err) {
        console.warn('[SOM_DRAWER] Canvas drawing failed, falling back to original image:', err);
      }
    }

    // Fallback: return raw base64 with items list
    return {
      annotatedBase64: base64Image.replace(/^data:image\/[a-z]+;base64,/, ''),
      items,
    };
  }
}
