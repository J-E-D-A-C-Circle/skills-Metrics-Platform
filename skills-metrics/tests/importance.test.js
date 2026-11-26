// =============================================================================
// importance.test.js · Tests for role-based skill importance (lib/importance.js) and the skills dashboard
//   (lib/server/analytics.js skillsOverview): the Nov 2026 Skills Assessment System update
// Run: npm test
// Sections (search for these markers): TEST · Resolving importance, TEST · Fairness, TEST · Skills dashboard
// No database: server-only and the database client are replaced with empty stand-ins.
// =============================================================================
import { describe, it, expect, vi } from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('../lib/server/db.js', () => ({ db: {} }));
import { importanceIndex, resolveImportance, makeResolver, isRelevant, SOURCE } from '../lib/importance.js';
import { personResults, resultCounts, skillsOverview } from '../lib/server/analytics.js';

// Departments: 1 = IT, 2 = Admin. Grades: 1 = Officer, 2 = Manager.
// Competencies: 10 = Cybersecurity (IT technical), 20 = Communication (general), 30 = Records filing (Admin technical).
const comps = new Map([[10, { id: 10, departmentId: 1, requiredLevel: 5 }], [20, { id: 20, departmentId: null, requiredLevel: 4 }], [30, { id: 30, departmentId: 2, requiredLevel: 5 }]]);
const itOfficer = { id: 1, departmentId: 1, gradeId: 1 }, itManager = { id: 2, departmentId: 1, gradeId: 2 }, admin = { id: 3, departmentId: 2, gradeId: 1 };

// ===== TEST · Resolving importance =====
describe('resolving importance', () => {
  it('defaults: own department and general skills are relevant at the competency level; other departments are not', () => {
    const r = makeResolver([], comps);
    expect(r(itOfficer, 10)).toMatchObject({ relevant: true, expectedLevel: 5, importance: null, source: SOURCE.DEFAULT });
    expect(r(itOfficer, 20)).toMatchObject({ relevant: true, expectedLevel: 4 });
    expect(r(admin, 10)).toMatchObject({ relevant: false }); // cybersecurity is not an Admin skill by default
  });
  it('the most specific setting wins: person, then role (department + grade), then department', () => {
    const rows = [
      { competencyId: 20, departmentId: 1, gradeId: null, staffId: null, importance: 3, expectedLevel: 3 }, // all of IT
      { competencyId: 20, departmentId: 1, gradeId: 2, staffId: null, importance: 5, expectedLevel: 5 }, // IT managers
      { competencyId: 20, departmentId: 1, gradeId: null, staffId: 1, importance: 1, expectedLevel: 1 }, // one IT officer
    ];
    const r = makeResolver(rows, comps);
    expect(r(itManager, 20)).toMatchObject({ importance: 5, expectedLevel: 5, source: SOURCE.ROLE });
    expect(r({ id: 9, departmentId: 1, gradeId: 1 }, 20)).toMatchObject({ importance: 3, expectedLevel: 3, source: SOURCE.DEPARTMENT });
    expect(r(itOfficer, 20)).toMatchObject({ importance: 1, relevant: false, source: SOURCE.PERSON });
  });
  it('an HOD can switch a general skill off for their department (importance 1 = not relevant)', () => {
    const r = makeResolver([{ competencyId: 10, departmentId: 2, gradeId: null, staffId: null, importance: 1, expectedLevel: 1 }], comps);
    expect(r(admin, 10).relevant).toBe(false);
    expect(isRelevant(1)).toBe(false); expect(isRelevant(2)).toBe(true); expect(isRelevant(null)).toBe(false);
  });
  it('a person override stops applying once the person moves department', () => {
    const idx = importanceIndex([{ competencyId: 20, departmentId: 1, gradeId: null, staffId: 1, importance: 1, expectedLevel: 1 }]);
    const moved = { ...itOfficer, departmentId: 2 };
    expect(resolveImportance(idx, moved, { id: 20, departmentId: null, requiredLevel: 4 })).toMatchObject({ relevant: true, source: SOURCE.DEFAULT });
  });
  it('expected levels are whole numbers from 1 to 5', () => {
    const r = makeResolver([{ competencyId: 10, departmentId: 1, gradeId: null, staffId: null, importance: 4, expectedLevel: 3.6 }], new Map([[10, { id: 10, departmentId: 1, requiredLevel: 4.5 }]]));
    expect(r(itOfficer, 10).expectedLevel).toBe(4);
    expect(makeResolver([], new Map([[10, { id: 10, departmentId: 1, requiredLevel: 0 }]]))(itOfficer, 10).expectedLevel).toBe(1);
  });
  it('an unknown competency is never relevant', () => {
    expect(makeResolver([], comps)(itOfficer, 99).relevant).toBe(false);
  });
});

// ===== TEST · Fairness =====
describe('fairness: irrelevant skills never penalise anyone', () => {
  it('a low score in a skill the role does not need does not lower the overall rating or add a gap', () => {
    const r = makeResolver([], comps);
    // The Admin officer scored 0 in Cybersecurity (not their skill) and 4 in Communication (expected 4).
    const results = personResults([
      { competencyId: 10, assessmentId: 1, average: 0, attemptsIncluded: 1 },
      { competencyId: 20, assessmentId: 1, average: 4, attemptsIncluded: 1 },
    ], undefined, cid => r(admin, cid));
    expect(Object.keys(results)).toEqual(['20']);
    expect(resultCounts(results)).toMatchObject({ assessed: 1, critical: 0, moderate: 0, none: 1, overall: 4 });
  });
});

// ===== TEST · Skills dashboard =====
describe('skills dashboard', () => {
  const R = (cid, average, expectedLevel) => ({ competencyId: cid, assessmentId: 1, average, attemptsIncluded: 1 });
  const applies = exp => cid => ({ relevant: true, expectedLevel: exp[cid] ?? 5, importance: 4 });
  const person = (id, name, departmentId, department, finals, exp = {}) => ({ id, staffNo: 'S' + id, name, departmentId, department, results: personResults(finals, undefined, applies(exp)) });
  const people = [
    person(1, 'Ama', 1, 'IT', [R(10, 5), R(20, 2)]),
    person(2, 'Kofi', 1, 'IT', [R(10, 4), R(20, 4)], { 20: 4 }),
    person(3, 'Efua', 2, 'Admin', [R(20, 3), R(30, 1)], { 20: 3, 30: 4 }),
    person(4, 'Yaw', 2, 'Admin', []),
  ];
  const competencies = [{ id: 10, name: 'Cybersecurity' }, { id: 20, name: 'Communication' }, { id: 30, name: 'Records filing' }];
  const o = skillsOverview(people, competencies);

  it('A. top skills: highest whole-number rating first', () => {
    expect(o.topSkills.map(s => [s.name, s.rating])).toEqual([['Cybersecurity', 5], ['Communication', 3], ['Records filing', 1]]);
    expect(o.topSkills.every(s => Number.isInteger(s.rating))).toBe(true);
  });
  it('B. top departments ranked by overall whole-number rating', () => {
    // IT: (5 + 2 + 4 + 4) / 4 = 3.75 -> 4; Admin: (3 + 1) / 2 = 2
    expect(o.topDepartments.map(d => [d.rank, d.name, d.rating])).toEqual([[1, 'IT', 4], [2, 'Admin', 2]]);
  });
  it('C. individuals with gaps show current vs expected for relevant skills only', () => {
    const names = o.individualsWithGaps.map(p => p.name);
    expect(names).toEqual(['Ama', 'Efua', 'Kofi']); // Ama and Efua each have a Critical Gap; Kofi only a Moderate one
    const efua = o.individualsWithGaps.find(p => p.name === 'Efua');
    expect(efua.gaps).toEqual([expect.objectContaining({ name: 'Records filing', current: 1, expected: 4, gap: 3, gapStatus: 'CRITICAL' })]); // Communication 3 of 3: no gap
    expect(o.individualsWithGaps.find(p => p.name === 'Kofi').gaps.map(g => g.name)).toEqual(['Cybersecurity']); // Communication meets its expected 4
  });
  it('D. departments with gaps: skills, affected employees and where training is needed', () => {
    const it_ = o.departmentGaps.find(d => d.name === 'IT');
    expect(it_.affectedEmployees).toBe(2);
    const comm = it_.skills.find(s => s.name === 'Communication');
    expect(comm).toMatchObject({ affected: 1, assessed: 2, critical: 1, trainingRequired: true });
    const admin_ = o.departmentGaps.find(d => d.name === 'Admin');
    expect(admin_).toMatchObject({ affectedEmployees: 1, people: 2, skillsWithGaps: 1 });
  });
});
