/* AN APP'S LOGO IN A ROW (1.8.0-test.7). The order: the MCP server's own icon
 * when it sent one (kept as a data URL when it was connected, never fetched to
 * draw), else the bundled mark (connectors/bundledLogos.ts), else the app's
 * first letter. Nothing here goes to the network. */

import { bundledLogo } from '../connectors/bundledLogos';

const SVG = 'http://www.w3.org/2000/svg';

export type LogoSource = 'server' | 'bundled' | 'letter';

/** Draw the logo into `host` (emptied first); says which source drew it. */
export function paintAppLogo(host: HTMLElement, app: string, logoKey: string, serverIcon: string | null = null): LogoSource {
  host.empty();
  host.addClass('aic-app-logo');
  host.removeClass('is-server', 'is-bundled', 'is-letter');
  if (serverIcon && /^data:image\/(png|svg\+xml|jpeg|webp|gif);base64,/i.test(serverIcon)) {
    host.addClass('is-server');
    const img = host.createEl('img', { cls: 'aic-app-logo__img' });
    img.src = serverIcon;
    img.alt = '';
    return 'server';
  }
  const mark = bundledLogo(logoKey);
  if (mark) {
    host.addClass('is-bundled');
    const doc = host.ownerDocument;
    const svg = doc.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'aic-app-logo__svg');
    const path = doc.createElementNS(SVG, 'path');
    if (mark.fill) {
      path.setAttribute('d', mark.fill);
      path.setAttribute('fill', 'currentColor');
    } else if (mark.stroke) {
      path.setAttribute('d', mark.stroke);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', 'currentColor');
      path.setAttribute('stroke-width', '2.6');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
    }
    svg.appendChild(path);
    host.appendChild(svg);
    return 'bundled';
  }
  host.addClass('is-letter');
  host.createSpan({ cls: 'aic-app-logo__letter', text: (app.trim().charAt(0) || '?').toUpperCase() });
  return 'letter';
}
