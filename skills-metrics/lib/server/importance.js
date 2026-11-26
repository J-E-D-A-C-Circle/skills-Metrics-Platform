// =============================================================================
// importance.js (server) · Loading and saving role-based skill importance (SkillImportance table)
// Screen / URL: none; server only. Feeds Role Skill Importance (/importance) and every results figure
// Used by: app/api/importance/**, lib/server/analytics.js, lib/server/reports.js
// Depends on: lib/server/{db,audit,http}.js, lib/importance.js (the rules), lib/permissions.js (department scope)
// Sections (search for these markers): IMPORTANCE · Loading, IMPORTANCE · Resolver for many people,
//   IMPORTANCE · Saving
// Who may change what: "Role skill importance > Set importance" (importance.manage), and only for departments in the
// person's department scope. A Head of Department (Manager / Supervisor, own department) therefore sets importance
// for their own department only; an Administrator with every department in scope can set it anywhere.
// =============================================================================
import 'server-only';
import { z } from 'zod';
import { db } from './db';
import { audit } from './audit';
import { ApiError, badRequest } from './http';
import { makeResolver } from '../importance';

// ===== IMPORTANCE · Loading =====
// Every SkillImportance row for the given departments (null = every department).
export async function importanceRows(departmentIds, tx = db) {
  if (Array.isArray(departmentIds) && !departmentIds.length) return [];
  return tx.skillImportance.findMany({
    where: Array.isArray(departmentIds) ? { departmentId: { in: departmentIds } } : {},
    select: { id: true, competencyId: true, departmentId: true, gradeId: true, staffId: true, importance: true, expectedLevel: true, updatedAt: true },
  });
}

// ===== IMPORTANCE · Resolver for many people =====
// For a list of staff ({ id, departmentId, gradeId }) and competency ids: (staff, competencyId) -> resolved setting.
export async function resolverFor(staff, competencyIds, tx = db) {
  const deptIds = [...new Set(staff.map(s => s.departmentId).filter(x => x != null))];
  const ids = [...new Set(competencyIds.map(Number))];
  const [rows, comps] = await Promise.all([
    importanceRows(deptIds, tx),
    ids.length ? tx.competency.findMany({ where: { id: { in: ids } }, select: { id: true, departmentId: true, requiredLevel: true } }) : [],
  ]);
  return makeResolver(rows, new Map(comps.map(c => [c.id, { id: c.id, departmentId: c.departmentId, requiredLevel: Number(c.requiredLevel) }])));
}

// ===== IMPORTANCE · Saving =====
// One save = several competencies for one target (a department, a role = department + grade, or one person).
// importance null = remove the setting (fall back to the next, less specific level).
export const ImportanceSave = z.object({
  departmentId: z.coerce.number().int().positive(),
  gradeId: z.coerce.number().int().positive().nullable().optional(),
  staffId: z.coerce.number().int().positive().nullable().optional(),
  items: z.array(z.object({
    competencyId: z.coerce.number().int().positive(),
    importance: z.coerce.number().int().min(1).max(5).nullable(),
    expectedLevel: z.coerce.number().int().min(1).max(5).nullable().optional(),
  })).min(1).max(500),
}).refine(b => !(b.gradeId && b.staffId), { message: 'Choose a grade or a person, not both.' });

export function assertDepartmentInScope(ctx, departmentId) {
  const ids = ctx.visibleDepartmentIds;
  if (ids !== null && !ids.includes(departmentId)) throw new ApiError(403, 'You can only set skill importance for your own department(s).');
}

export async function saveImportance(ctx, body, { ip } = {}) {
  const { departmentId, items } = body, gradeId = body.gradeId ?? null, staffId = body.staffId ?? null;
  assertDepartmentInScope(ctx, departmentId);
  const dept = await db.department.findUnique({ where: { id: departmentId } });
  if (!dept) throw badRequest('Department not found.');
  if (gradeId != null && !(await db.grade.findUnique({ where: { id: gradeId } }))) throw badRequest('Grade not found.');
  if (staffId != null) {
    const s = await db.staffRecord.findUnique({ where: { id: staffId } });
    if (!s || s.departmentId !== departmentId) throw badRequest('That person is not in this department.');
  }
  const cids = [...new Set(items.map(i => i.competencyId))];
  const comps = await db.competency.findMany({ where: { id: { in: cids } }, select: { id: true, requiredLevel: true } });
  if (comps.length !== cids.length) throw badRequest('One or more competencies were not found.');
  const reqOf = new Map(comps.map(c => [c.id, Math.max(1, Math.round(Number(c.requiredLevel)))]));
  return db.$transaction(async tx => {
    const existing = await tx.skillImportance.findMany({ where: { departmentId, competencyId: { in: cids } } });
    const same = r => (r.gradeId ?? null) === gradeId && (r.staffId ?? null) === staffId;
    const changes = [];
    for (const it of items) {
      const cur = existing.filter(r => r.competencyId === it.competencyId && same(r));
      if (it.importance == null) {
        for (const r of cur) { await tx.skillImportance.delete({ where: { id: r.id } }); changes.push({ competencyId: it.competencyId, before: pick(r), after: null }); }
        continue;
      }
      const data = { importance: it.importance, expectedLevel: it.expectedLevel ?? cur[0]?.expectedLevel ?? reqOf.get(it.competencyId) ?? 5, updatedById: ctx.account.id };
      if (cur.length) {
        await tx.skillImportance.update({ where: { id: cur[0].id }, data });
        for (const extra of cur.slice(1)) await tx.skillImportance.delete({ where: { id: extra.id } }); // tidy accidental duplicates
        if (cur[0].importance !== data.importance || cur[0].expectedLevel !== data.expectedLevel) changes.push({ competencyId: it.competencyId, before: pick(cur[0]), after: pick(data) });
      } else {
        await tx.skillImportance.create({ data: { competencyId: it.competencyId, departmentId, gradeId, staffId, ...data } });
        changes.push({ competencyId: it.competencyId, before: null, after: pick(data) });
      }
    }
    if (changes.length) await audit({ actorId: ctx.account.id, action: 'importance.update', entityType: 'SkillImportance', entityId: departmentId,
      before: { departmentId, gradeId, staffId, items: changes.map(c => ({ competencyId: c.competencyId, ...c.before })) },
      after: { departmentId, gradeId, staffId, items: changes.map(c => ({ competencyId: c.competencyId, ...c.after })) }, ip }, tx);
    return { changed: changes.length };
  });
}
const pick = r => (r ? { importance: r.importance, expectedLevel: r.expectedLevel } : null);
