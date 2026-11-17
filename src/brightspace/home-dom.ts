/** The organisation home page: where our widget goes and Brightspace's own widget frame. Details: reference/dom-contract.md section 7. */

/** True on the organisation home page (the one with the My Courses widget), false on a course home. */
export function isOrgHome(doc: Document): boolean {
  // A course home has the same layout and banner; only on the organisation home is the page's org unit the organisation itself.
  try {
    const context = JSON.parse(doc.documentElement.getAttribute('data-global-context') ?? 'null');
    return !!context?.orgUnitId && String(context.orgUnitId) === String(context.orgId);
  } catch {
    return false;
  }
}

/** The empty full-width slot under the welcome banner, and the welcome banner element itself. */
export function locateHomeSlot(doc: Document): { slot: HTMLElement; welcome: HTMLElement | null } | null {
  // The layout's top panel: the container's first child, which USC has given no widget.
  const slot = doc.querySelector('.d2l-homepage > .homepage-container')?.firstElementChild;
  if (!slot?.classList.contains('homepage-col-12')) return null;
  // Brightspace may replace the banner's contents; the element and its id persist.
  return { slot: slot as HTMLElement, welcome: doc.getElementById('CourseImageBannerPlaceholderId') };
}

const TITLE_ID = 'pn-home-title';

/**
 * Builds an empty widget using Brightspace's own widget markup and classes, so the page's CSS frames it
 * exactly like Announcements or Calendar. `root` goes into the slot; our content renders into `body`.
 */
export function createWidgetFrame(doc: Document, title: string): { root: HTMLElement; body: HTMLElement } {
  const root = doc.createElement('div');
  root.className = 'd2l-widget d2l-tile';
  root.setAttribute('role', 'region');
  root.setAttribute('aria-labelledby', TITLE_ID);
  // A plain div for the content, not <d2l-expand-collapse-content>: that element is only a collapse animation.
  root.innerHTML = `
    <div class="d2l-widget-header">
      <div class="d2l-homepage-header-wrapper"><h2 class="d2l-heading vui-heading-4" id="${TITLE_ID}"></h2></div>
      <div class="d2l-clear"></div>
    </div>
    <div class="d2l-widget-content"><div class="d2l-widget-content-padding"></div></div>`;
  // Stands in for the context-menu button that gives native headers their height, so the title sits where theirs does.
  root.querySelector<HTMLElement>('.d2l-widget-header')!.style.minHeight = '1.4rem';
  root.querySelector('h2')!.textContent = title;
  return { root, body: root.querySelector<HTMLElement>('.d2l-widget-content-padding')! };
}
