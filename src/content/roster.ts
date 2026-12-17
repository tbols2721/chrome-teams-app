// Reads the people of a meeting from the page: the People panel (roster) of a
// meeting, and the attendance report of a recap (Attendance tab). Teams draws
// both with accessible roles and labels, so the reader goes by those, not by
// class names. The lists are virtual: a read sees the people on the screen, so
// the content script reads again as the user scrolls and merges the reads.

import { attendanceParticipants, mergeParticipants, participantFromRoster, type Participant } from '../core/participants';

/** The panel of a meeting's people: its label or its heading. */
const PANEL_LABEL = /^(participants|people|attendees|in this meeting)\b/i;
/** Section headers of the roster. */
const SECTION = /^(in this meeting|in the meeting|participants|presenters|attendees|organi[sz]ers?|others invited|invited|not joined|suggestions?|waiting in (the )?lobby|lobby)\b/i;
const INVITED = /invited|not joined/i;
const SKIPPED = /^suggestions?\b/i;
const ITEM = '[role="treeitem"], [role="listitem"], [role="option"], li';
const CONTROL = 'button, [role="button"], [role="menu"], [role="menuitem"], [role="tooltip"], input, select, svg, style, script';

function labelOf(element: Element): string {
  const labelled = element.getAttribute('aria-labelledby');
  if (labelled) {
    const text = labelled
      .split(/\s+/)
      .map((id) => element.ownerDocument.getElementById(id)?.textContent ?? '')
      .join(' ')
      .trim();
    if (text) return text;
  }
  return (element.getAttribute('aria-label') ?? '').trim();
}

/** The People panel: a region, a tree, or a list whose label or heading says so. */
export function findRosterPanel(doc: Document): Element | null {
  const hinted = doc.querySelectorAll('[data-tid*="roster" i], [data-tid*="participants-panel" i], [data-tid*="people-panel" i]');
  for (const element of Array.from(hinted)) if (element.querySelector(ITEM)) return element;
  const labelled = doc.querySelectorAll('[aria-label], [aria-labelledby]');
  for (const element of Array.from(labelled)) {
    if (element.matches('button, [role="button"], [role="tab"], a')) continue;
    if (PANEL_LABEL.test(labelOf(element)) && element.querySelector(ITEM)) return element;
  }
  for (const heading of Array.from(doc.querySelectorAll('h1, h2, h3, [role="heading"]'))) {
    if (!PANEL_LABEL.test((heading.textContent ?? '').trim())) continue;
    // The panel is the nearest container of the heading that has entries.
    let container = heading.parentElement;
    for (let depth = 0; container && depth < 6; depth += 1, container = container.parentElement) {
      if (container.querySelector(ITEM)) return container;
    }
  }
  return null;
}

/** The texts of an entry in page order, without the labels of its buttons. */
function entryLines(entry: Element): string[] {
  const lines: string[] = [];
  const walker = entry.ownerDocument.createTreeWalker(entry, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || parent.closest(CONTROL)) continue;
    // A nested entry (the people of a section) is read on its own.
    const owner = parent.closest(ITEM);
    if (owner && owner !== entry) continue;
    const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text && lines[lines.length - 1] !== text) lines.push(text);
  }
  return lines;
}

function entryLabels(entry: Element): string[] {
  const labels = [labelOf(entry), entry.getAttribute('title') ?? ''];
  for (const element of Array.from(entry.querySelectorAll('[title], img[alt], [aria-label]'))) {
    if (element.closest(CONTROL) || element.closest(ITEM) !== entry) continue;
    labels.push(element.getAttribute('title') ?? '', element.getAttribute('alt') ?? '', element.getAttribute('aria-label') ?? '');
  }
  return labels.filter((label) => label.trim().length > 0);
}

/** The section of an entry: the nearest group or parent entry with a section title. */
function sectionOf(entry: Element, panel: Element): string {
  for (let node = entry.parentElement; node && node !== panel; node = node.parentElement) {
    const label = labelOf(node);
    if (SECTION.test(label)) return label;
    if (node.matches(ITEM)) {
      const own = entryLines(node)[0] ?? '';
      if (SECTION.test(own)) return own;
    }
  }
  // A flat list: the last section title before the entry.
  let section = '';
  for (const element of Array.from(panel.querySelectorAll('[role="heading"], h2, h3, h4, [aria-expanded]'))) {
    if (element.compareDocumentPosition(entry) & Node.DOCUMENT_POSITION_FOLLOWING) {
      const text = (labelOf(element) || element.textContent || '').trim();
      if (SECTION.test(text)) section = text;
    }
  }
  return section;
}

/** The people of the People panel, or null when no panel is open. */
export function readRoster(doc: Document): Participant[] | null {
  const panel = findRosterPanel(doc);
  if (!panel) return null;
  const people: Participant[] = [];
  for (const entry of Array.from(panel.querySelectorAll(ITEM))) {
    const lines = entryLines(entry);
    // A section header ("In this meeting (3)") is not a person.
    if (lines.length > 0 && SECTION.test(lines[0]!) && entry.querySelector(ITEM)) continue;
    if (lines.length <= 1 && SECTION.test(lines[0] ?? labelOf(entry))) continue;
    const section = sectionOf(entry, panel);
    if (SKIPPED.test(section)) continue;
    const person = participantFromRoster(lines, entryLabels(entry));
    if (!person) continue;
    if (INVITED.test(section)) person.status = 'invited';
    people.push(person);
  }
  return mergeParticipants([], people);
}

function cellText(cell: Element): string {
  return (cell.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** The people of the attendance tables on the page (the Attendance tab of a recap), or null. */
export function readAttendance(doc: Document): Participant[] | null {
  let result: Participant[] | null = null;
  for (const table of Array.from(doc.querySelectorAll('table, [role="grid"], [role="table"], [role="treegrid"]'))) {
    const headers = Array.from(table.querySelectorAll('th, [role="columnheader"]')).map(cellText);
    if (headers.length < 2) continue;
    const rows: string[][] = [];
    for (const row of Array.from(table.querySelectorAll('tr, [role="row"]'))) {
      const cells = Array.from(row.querySelectorAll('td, [role="gridcell"], [role="cell"], [role="rowheader"]'));
      if (cells.length > 0) rows.push(cells.map(cellText));
    }
    const people = attendanceParticipants(headers, rows);
    if (people) result = mergeParticipants(result ?? [], people);
  }
  return result;
}

/** Everyone that the page lists now: the roster and the attendance report. */
export function readParticipants(doc: Document): Participant[] {
  return mergeParticipants(readRoster(doc) ?? [], readAttendance(doc) ?? []);
}
