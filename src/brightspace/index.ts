/**
 * Everything that knows how Brightspace is built: its pages' DOM and its data endpoints.
 * Runs in content scripts, on https://brightspace.usc.edu, with the student's own session.
 * Verified details: reference/dom-contract.md and reference/brightspace-api-notes.md.
 *
 * Rules for this layer:
 *  - GET requests to the same origin only. Never write to Brightspace.
 *  - Never throw for "not there" or "not allowed": return null or an empty list, and log once
 *    with the "[Syllabuddy]" prefix so a failure on the live site can be diagnosed.
 *  - Prefer Brightspace's JSON endpoints; fall back to parsing the page the student would see.
 */
export * from './grades-dom';
export * from './home-dom';
export * from './data';
