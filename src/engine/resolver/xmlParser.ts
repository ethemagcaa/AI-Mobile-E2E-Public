import { ScreenModel, UIElement, ElementRole } from '../../types/inspector';

/**
 * Pure TypeScript Android uiautomator XML hierarchy parser.
 * Works uniformly in Browser and Node.js testing environments.
 */
export class XmlHierarchyParser {
  /**
   * Parses an Android uiautomator XML dump string into a structured ScreenModel.
   */
  public static parseXmlToScreenModel(
    xmlString: string,
    screenWidth = 1080,
    screenHeight = 2400,
    deviceId = 'local-device'
  ): ScreenModel {
    const rawElements: UIElement[] = [];
    let detectedPackage = '';

    // Regex to match <node ... /> or <node ...> tags
    const nodeRegex = /<node\b([^>]*?)(?:\/>|>)/gi;
    let match: RegExpExecArray | null;
    let elemIndex = 0;

    while ((match = nodeRegex.exec(xmlString)) !== null) {
      const attrStr = match[1];
      const attrs = this.parseAttributes(attrStr);

      const text = attrs['text'] || '';
      const contentDesc = attrs['content-desc'] || '';
      const resourceId = attrs['resource-id'] || '';
      const className = attrs['class'] || '';
      const pkg = attrs['package'] || '';
      if (pkg && !detectedPackage) detectedPackage = pkg;

      const clickable = attrs['clickable'] === 'true';
      const enabled = attrs['enabled'] !== 'false';
      const focusable = attrs['focusable'] === 'true';
      const focused = attrs['focused'] === 'true';
      const scrollable = attrs['scrollable'] === 'true';
      const selected = attrs['selected'] === 'true';
      const checked = attrs['checked'] === 'true';

      const bounds = this.parseBounds(attrs['bounds']);
      const [x1, y1, x2, y2] = bounds;
      const width = Math.max(0, x2 - x1);
      const height = Math.max(0, y2 - y1);
      const centerX = Math.round((x1 + x2) / 2);
      const centerY = Math.round((y1 + y2) / 2);

      // Check visibility: must have positive dimension and fall inside/around screen viewport
      const visible = width > 0 && height > 0 && x2 > 0 && y2 > 0 && x1 < screenWidth && y1 < screenHeight;
      const role = this.inferRole(className, clickable, scrollable, text);

      elemIndex++;
      const id = `el_${elemIndex}`;

      rawElements.push({
        id,
        text,
        contentDescription: contentDesc,
        resourceId,
        className,
        packageName: pkg || detectedPackage,
        clickable,
        enabled,
        focusable,
        focused,
        scrollable,
        selected,
        checked,
        bounds,
        centerX,
        centerY,
        visible,
        role,
      });
    }

    const xmlHash = this.computeHash(xmlString);

    return {
      deviceId,
      packageName: detectedPackage || 'com.unknown.app',
      screenWidth,
      screenHeight,
      timestamp: Date.now(),
      elementCount: rawElements.length,
      clickableElementCount: rawElements.filter((e) => e.clickable).length,
      scrollableElementCount: rawElements.filter((e) => e.scrollable).length,
      rawXml: xmlString,
      xmlSizeBytes: xmlString.length,
      xmlHash,
      elements: rawElements,
    };
  }

  public static computeHash(content: string): string {
    let hash = 0;
    for (let i = 0; i < content.length; i++) {
      const char = content.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash |= 0; // Convert to 32bit integer
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  private static parseAttributes(attrStr: string): Record<string, string> {
    const attrs: Record<string, string> = {};
    const attrRegex = /([a-zA-Z0-9_\-:]+)="([^"]*)"/g;
    let match: RegExpExecArray | null;
    while ((match = attrRegex.exec(attrStr)) !== null) {
      attrs[match[1]] = this.decodeXmlEntities(match[2]);
    }
    return attrs;
  }

  private static parseBounds(boundsStr: string | undefined): [number, number, number, number] {
    if (!boundsStr) return [0, 0, 0, 0];
    // Pattern: [x1,y1][x2,y2]
    const m = boundsStr.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    if (m) {
      return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10), parseInt(m[4], 10)];
    }
    return [0, 0, 0, 0];
  }

  private static inferRole(className: string, clickable: boolean, scrollable: boolean, text: string): ElementRole {
    const cls = (className || '').toLowerCase();
    if (scrollable || cls.includes('recyclerview') || cls.includes('scrollview') || cls.includes('viewpager') || cls.includes('listview')) {
      return 'SCROLLCONTAINER';
    }
    if (cls.includes('edittext')) return 'INPUT';
    if (cls.includes('checkbox')) return 'CHECKBOX';
    if (cls.includes('switch')) return 'SWITCH';
    if (cls.includes('imagebutton')) return 'IMAGEBUTTON';
    if (cls.includes('button') || (clickable && text.trim().length > 0 && text.trim().length < 40)) return 'BUTTON';
    if (cls.includes('imageview') || cls.includes('image')) return 'IMAGE';
    if (cls.includes('textview') || text.trim().length > 0) return 'TEXT';
    return 'UNKNOWN';
  }

  private static decodeXmlEntities(str: string): string {
    return str
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }
}
