/**
 * Where model calls actually run: here, in the service worker. The rest of the background imports
 * from this file, so moving the calls to another context changes this file only.
 *
 * Why the worker and not an offscreen document (reference/chrome-notes.md section 1): Chrome's only
 * limit on a long fetch is the 30 s idle timer, and the keep-awake tick in index.ts resets it.
 * Calls of 170 s and 330 s completed in the worker that way; streaming alone did not keep it alive.
 */
import * as ai from '../ai';

/**
 * Ollama and other local servers answer 403 to a request whose Origin is a browser extension, and
 * Chrome puts that header on every POST the worker sends. This removes it from this extension's own
 * requests to this computer only; web pages and cloud providers are not affected.
 * A session rule, set again at every worker start, because it names the extension's id
 * (chrome-notes section 4: a static rule without the initiator would also rewrite page requests).
 */
const originRule: Promise<unknown> = chrome.declarativeNetRequest
  .updateSessionRules({
    removeRuleIds: [1],
    addRules: [
      {
        id: 1,
        priority: 1,
        action: { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'remove' }] },
        condition: { initiatorDomains: [chrome.runtime.id], requestDomains: ['localhost', '127.0.0.1'], resourceTypes: ['xmlhttprequest'] },
      },
    ],
  })
  .catch((e) => console.warn('[Syllabuddy] origin rule not set', e));

/** A call made right after the worker wakes must not overtake the rule. */
function afterRule<A extends unknown[], R>(fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return async (...args) => {
    await originRule;
    return fn(...args);
  };
}

export const compileSyllabus = afterRule(ai.compileSyllabus);
export const mapItems = afterRule(ai.mapItems);
export const askLine = afterRule(ai.askLine);
export const proposeChanges = afterRule(ai.proposeChanges);
export const checkProvider = afterRule(ai.checkProvider);
