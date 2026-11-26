// =============================================================================
// importance.js · Role-based skill importance: which skills matter for a person, how much, and to what level
// Screen / URL: no screen of its own; used by Role Skill Importance (/importance), dashboards, reports and profiles
// Who sees it: everyone (pure functions; server and browser can both import it; no database or browser code)
// Used by: lib/server/importance.js, lib/server/analytics.js, lib/server/reports.js, tests/importance.test.js
// Depends on: lib/scoring.js (wholeRating)
// Sections (search for these markers): IMPORTANCE · Rules, IMPORTANCE · Index, IMPORTANCE · Resolve
// Business rules (Skills Assessment System update, Nov 2026):
//   - Importance is decided per ROLE (department + grade / job level) by the Head of Department, with optional
//     per-person overrides for individual responsibilities. It is never one value for the whole organisation.
//   - A skill counts for a person only when it is RELEVANT to their role: importance 2 (Of Minor Importance) or
//     higher. Importance 1 (Not Important) = not relevant: the skill is left out of their ratings, gap figures and
//     every department / organisation figure, so nobody is penalised for a skill their job does not need.
//   - The old organisation-wide "current importance" on each competency is OFF: it is never read here.
//   - Expected level = the whole-number proficiency the role needs (1 to 5). Gap = expected level − rating.
//   - Most specific setting wins: person → department + grade → whole department → default.
//   - Default (nothing set by the HOD yet): the person's own department's technical skills and general skills
//     (no department) are relevant at the competency's required level; other departments' skills are not relevant.
// =============================================================================
import { wholeRating } from './scoring.js';

// ===== IMPORTANCE · Rules =====
export const RELEVANT_FROM = 2; // importance 2..5 = relevant; 1 = Not Important = not relevant
export const SOURCE = Object.freeze({ PERSON: 'PERSON', ROLE: 'ROLE', DEPARTMENT: 'DEPARTMENT', DEFAULT: 'DEFAULT' });
export const SOURCE_LABEL = Object.freeze({ PERSON: 'Set for this person', ROLE: 'Set for this role', DEPARTMENT: 'Set for the department', DEFAULT: 'Default (not set by HOD)' });
export const isRelevant = importance => importance != null && Number(importance) >= RELEVANT_FROM;
// Expected level as a whole number 1..5 (a level of 0 would make every gap disappear, so 1 is the floor).
export const expectedLevelOf = v => { const n = wholeRating(v); return n == null ? null : Math.max(1, n); };

// ===== IMPORTANCE · Index =====
// rows: SkillImportance rows { competencyId, departmentId, gradeId|null, staffId|null, importance, expectedLevel }.
// Returns a lookup keyed by the most specific match. A person override only applies while the person is still in
// the department it was set for (moving department drops it, because the new HOD decides).
const kPerson = (staffId, departmentId, cid) => 'p:' + staffId + ':' + departmentId + ':' + cid;
const kRole = (departmentId, gradeId, cid) => 'r:' + departmentId + ':' + gradeId + ':' + cid;
const kDept = (departmentId, cid) => 'd:' + departmentId + ':' + cid;
export function importanceIndex(rows) {
  const m = new Map();
  for (const r of rows || []) {
    const v = { importance: Number(r.importance), expectedLevel: expectedLevelOf(r.expectedLevel) };
    if (r.staffId != null) m.set(kPerson(r.staffId, r.departmentId, r.competencyId), { ...v, source: SOURCE.PERSON });
    else if (r.gradeId != null) m.set(kRole(r.departmentId, r.gradeId, r.competencyId), { ...v, source: SOURCE.ROLE });
    else m.set(kDept(r.departmentId, r.competencyId), { ...v, source: SOURCE.DEPARTMENT });
  }
  return m;
}

// ===== IMPORTANCE · Resolve =====
// staff: { id, departmentId, gradeId }. competency: { id, departmentId, requiredLevel }.
// Returns { importance (null = default), expectedLevel, relevant, source }.
export function resolveImportance(index, staff, competency) {
  const cid = competency.id, d = staff?.departmentId;
  const hit = d == null ? null
    : (index.get(kPerson(staff.id, d, cid)) || (staff.gradeId != null ? index.get(kRole(d, staff.gradeId, cid)) : null) || index.get(kDept(d, cid)));
  const fallbackLevel = expectedLevelOf(competency.requiredLevel ?? 5) ?? 5;
  if (hit) return { importance: hit.importance, expectedLevel: hit.expectedLevel ?? fallbackLevel, relevant: isRelevant(hit.importance), source: hit.source };
  const mine = competency.departmentId == null || (d != null && competency.departmentId === d);
  return { importance: null, expectedLevel: fallbackLevel, relevant: mine, source: SOURCE.DEFAULT };
}
// A function (staff, competencyId) -> resolved setting, for code that handles many people and competencies.
// compById: Map or object of competencies { id, departmentId, requiredLevel }. Unknown competencies are not relevant.
export function makeResolver(rows, compById) {
  const index = importanceIndex(rows), get = id => (compById instanceof Map ? compById.get(Number(id)) : compById[id]);
  return (staff, competencyId) => {
    const c = get(competencyId);
    if (!c) return { importance: null, expectedLevel: 5, relevant: false, source: SOURCE.DEFAULT };
    return resolveImportance(index, staff, { ...c, id: Number(competencyId) });
  };
}
