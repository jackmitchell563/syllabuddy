/** The Content page (/d2l/le/content/{ou}/Home). Details: reference/dom-contract.md section 9. */

export interface OpenModule {
  /** Title of the module the page has open. */
  title: string;
  /** Its topics. `kind` is Brightspace's own label, e.g. "PDF document". */
  topics: { topicId: string; title: string; kind: string | null }[];
}

/**
 * The module the Content page has open, with its topics. The page lists topics for that one module only;
 * the tree on the left has modules and no topics. null when the page is not recognised.
 */
export function readOpenModule(doc: Document): OpenModule | null {
  const main = doc.querySelector('#d2l_two_panel_selector_main');
  if (!main) return null;
  const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const topics: OpenModule['topics'] = [];
  for (const a of main.querySelectorAll('a[id^="d2l_content_"][href*="/viewContent/"]')) {
    const topicId = a.getAttribute('href')?.match(/\/viewContent\/(\d+)\/View/)?.[1];
    // title="'ABC 101 syllabus' - PDF document"
    if (topicId) topics.push({ topicId, title: text(a), kind: a.getAttribute('title')?.match(/' - (.+)$/)?.[1] ?? null });
  }
  return { title: text(main.querySelector('h1.d2l-page-title')), topics };
}
