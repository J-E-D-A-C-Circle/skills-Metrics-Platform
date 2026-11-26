// Route GET /api/importance · the skill importance settings for one department, role (department + grade) or person
// Route PUT /api/importance · save importance and expected levels for one department, role or person
// =============================================================================
// Used by: components/admin/SMImportance.tsx (Role Skill Importance, /importance)
// Depends on: lib/server/{db,session,http,importance}, lib/importance.js
// Sections (search for these markers): IMPORTANCE API · Read, IMPORTANCE API · Save
// Reading needs "View role skill importance"; saving needs "Set role skill importance". Both are limited to the
// departments in the person's scope, so a Head of Department only sees and sets their own department.
// Query (GET): departmentId (defaults to the first department in scope), gradeId or staffId (optional target),
//   all=1 to also list other departments' technical skills (an HOD can make one relevant to their staff).
// =============================================================================
import { db } from '@/lib/server/db';
import { requirePermission } from '@/lib/server/session';
import { json, handle, readBody, clientIp, ApiError } from '@/lib/server/http';
import { num } from '@/lib/server/analytics';
import { importanceRows, saveImportance, ImportanceSave, assertDepartmentInScope } from '@/lib/server/importance';
import { importanceIndex, resolveImportance, SOURCE, RELEVANT_FROM } from '@/lib/importance';

// ===== IMPORTANCE API · Read =====
export const GET = handle(async req => {
  const ctx = await requirePermission('importance.view');
  const p = new URL(req.url).searchParams;
  const scopeIds = ctx.visibleDepartmentIds;
  const departments = await db.department.findMany({ where: { active: true, ...(scopeIds === null ? {} : { id: { in: scopeIds } }) }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
  if (!departments.length) return json({ departments: [], grades: [], staff: [], competencies: [], rows: [], canEdit: false });
  const departmentId = num(p.get('departmentId')) ?? departments[0].id;
  assertDepartmentInScope(ctx, departmentId);
  const gradeId = num(p.get('gradeId')) ?? null, staffId = num(p.get('staffId')) ?? null;
  const [grades, staff, comps, rows] = await Promise.all([
    db.grade.findMany({ where: { active: true }, orderBy: { rank: 'asc' }, select: { id: true, name: true } }),
    db.staffRecord.findMany({ where: { departmentId, status: 'ACTIVE' }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }], select: { id: true, staffNo: true, firstName: true, lastName: true, otherNames: true, gradeId: true, designation: true } }),
    db.competency.findMany({ where: { active: true }, include: { category: true }, orderBy: { name: 'asc' } }),
    importanceRows([departmentId]),
  ]);
  const person = staffId ? staff.find(s => s.id === staffId) : null;
  if (staffId && !person) throw new ApiError(404, 'That person is not an active member of this department.');
  // The target whose effective settings are shown: a person, a role (department + grade) or the whole department.
  const target = person ? { id: person.id, departmentId, gradeId: person.gradeId } : { id: -1, departmentId, gradeId };
  const index = importanceIndex(rows), explicit = new Set(rows.map(r => r.competencyId));
  const showAll = p.get('all') === '1';
  const level = person ? SOURCE.PERSON : gradeId ? SOURCE.ROLE : SOURCE.DEPARTMENT;
  const list = comps.filter(c => showAll || c.departmentId == null || c.departmentId === departmentId || explicit.has(c.id)).map(c => {
    const eff = resolveImportance(index, target, { id: c.id, departmentId: c.departmentId, requiredLevel: Number(c.requiredLevel) });
    return { id: c.id, code: c.code, name: c.name, category: c.category?.name || null, group: c.category?.group || null, departmentId: c.departmentId,
      general: c.departmentId == null, ownDepartment: c.departmentId === departmentId,
      importance: eff.importance, expectedLevel: eff.expectedLevel, relevant: eff.relevant, source: eff.source,
      // true when the value shown is set at exactly this level (person / role / department), so it can be cleared.
      setHere: eff.source === level };
  });
  const fullName = s => [s.firstName, s.otherNames, s.lastName].filter(Boolean).join(' ');
  return json({
    departments, grades, departmentId, gradeId, staffId, relevantFrom: RELEVANT_FROM,
    staff: staff.map(s => ({ id: s.id, staffNo: s.staffNo, name: fullName(s), gradeId: s.gradeId, designation: s.designation })),
    competencies: list, canEdit: ctx.user.perms.includes('importance.manage'),
    configured: { department: rows.filter(r => !r.gradeId && !r.staffId).length, roles: new Set(rows.filter(r => r.gradeId).map(r => r.gradeId)).size, people: new Set(rows.filter(r => r.staffId).map(r => r.staffId)).size },
  });
});

// ===== IMPORTANCE API · Save =====
export const PUT = handle(async req => {
  const ctx = await requirePermission('importance.manage');
  const body = await readBody(req, ImportanceSave);
  const r = await saveImportance(ctx, body, { ip: clientIp(req) });
  return json({ ok: true, ...r });
});
